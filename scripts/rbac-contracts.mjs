import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { load } from "js-yaml";
import ts from "typescript";

export const TARGETS = [
  ["identity", "GET", "/permissions/matrix"],
  ["identity", "POST", "/auth/invitations"],
  ["contract", "GET", "/contracts"],
  ["contract", "POST", "/contracts"],
  ["signing", "GET", "/signing-sessions"],
  ["signing", "POST", "/signing-sessions"],
  ["execution", "GET", "/executions"],
  ["execution", "POST", "/contract-imports"],
  ["decision", "GET", "/rule-sets"],
  ["decision", "POST", "/evaluations"],
  ["payment", "GET", "/payment-orders"],
  ["payment", "POST", "/payment-orders"],
  ["audit", "GET", "/audit-entries"],
  ["audit", "POST", "/audit/anchors"],
];

function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory()
      ? files(path)
      : path.endsWith(".ts")
        ? [path]
        : [];
  });
}

function decorators(node) {
  return (ts.canHaveDecorators(node) ? ts.getDecorators(node) : []) ?? [];
}

function call(decorator, name) {
  const expression = decorator.expression;
  return ts.isCallExpression(expression) &&
    expression.expression.getText() === name
    ? expression
    : null;
}

function argument(expression) {
  if (!expression.arguments.length) return "";
  const value = expression.arguments[0];
  return ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)
    ? value.text
    : null;
}

/** Read actual decorators; never infer a permission from a URL's spelling. */
export function controllerPermissions(directory) {
  const found = new Map();
  for (const file of files(directory)) {
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    function visit(node) {
      if (ts.isClassDeclaration(node)) {
        const controller = decorators(node)
          .map((d) => call(d, "Controller"))
          .find(Boolean);
        if (controller) {
          const prefix = argument(controller);
          for (const method of node.members) {
            const marks = decorators(method);
            const permission = marks
              .map((d) => call(d, "RequirePermission"))
              .find(Boolean);
            if (!permission || prefix === null) continue;
            for (const verb of ["Get", "Post", "Put", "Patch", "Delete"]) {
              const endpoint = marks.map((d) => call(d, verb)).find(Boolean);
              if (!endpoint || argument(endpoint) === null) continue;
              const path =
                "/" +
                [prefix, argument(endpoint)]
                  .filter(Boolean)
                  .join("/")
                  .replace(/:([A-Za-z0-9_]+)/g, "{$1}");
              const key = `${verb.toUpperCase()} ${path}`;
              if (found.has(key))
                throw new Error(`Duplicate controller route: ${key}`);
              found.set(key, {
                permission: argument(permission),
                source: `${file}:${source.getLineAndCharacterOfPosition(method.getStart(source)).line + 1}`,
              });
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return found;
}

export function loadContracts(root) {
  const matrix = JSON.parse(
    readFileSync(join(root, "packages/contracts/permissions.json"), "utf8"),
  );
  const grants = new Map(
    matrix.modules.flatMap((m) => m.permissions).map((p) => [p.key, p.grants]),
  );
  const services = new Map();
  let chassis;
  for (const [service] of TARGETS) {
    if (services.has(service)) continue;
    const directory = join(root, "..", `btl-backend-${service}`);
    const spec = load(
      readFileSync(join(directory, "service/openapi.yaml"), "utf8"),
    );
    services.set(service, { directory, spec, controllers: null });
  }
  function route(service, method, path) {
    const item = services.get(service);
    const operation = item.spec.paths?.[path]?.[method.toLowerCase()];
    if (!operation)
      throw new Error(`Not declared in OpenAPI: ${service} ${method} ${path}`);
    if (!operation["x-permission"] && item.controllers === null) {
      chassis ??= controllerPermissions(join(root, "packages/nest-common/src"));
      item.controllers = new Map([
        ...chassis,
        ...controllerPermissions(join(item.directory, "service/src")),
      ]);
    }
    const actual = item.controllers?.get(`${method} ${path}`);
    const permission = operation["x-permission"] ?? actual?.permission;
    if (!permission || !grants.has(permission))
      throw new Error(`No canonical permission: ${service} ${method} ${path}`);
    if (actual && actual.permission !== permission)
      throw new Error(
        `OpenAPI/controller permission mismatch: ${service} ${method} ${path}`,
      );
    return {
      service,
      method,
      path,
      permission,
      grants: grants.get(permission),
      permissionSource: operation["x-permission"]
        ? "openapi:x-permission"
        : relative(root, actual.source),
    };
  }
  return {
    matrix,
    services,
    route,
    targets: TARGETS.map((args) => route(...args)),
  };
}
