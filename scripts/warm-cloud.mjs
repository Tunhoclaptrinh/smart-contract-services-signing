// Operator-invoked readiness check, not a scheduled keep-alive.
import { readFile } from "node:fs/promises";
const args = process.argv.slice(2);
const file = args.find((v) => !v.startsWith("--")) ?? ".hosting/services.json";
const urls = JSON.parse(await readFile(file, "utf8"));
const allowed = new Set([
  "identity",
  "contract",
  "signing",
  "execution",
  "decision",
  "payment",
  "audit",
  "gateway",
]);
if (
  Object.keys(urls).length !== allowed.size ||
  Object.keys(urls).some((name) => !allowed.has(name))
)
  throw new Error("services.json must contain the 7 service URLs and gateway");
const deadline = Date.now() + 5 * 60_000;
const outcomes = await Promise.all(
  Object.entries(urls).map(async ([name, origin]) => {
    const url = new URL(origin);
    if (
      url.protocol !== "https:" ||
      url.hostname.endsWith(".invalid") ||
      /YOUR-/i.test(url.hostname) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error(`Invalid HTTPS origin for ${name}`);
    const endpoint = new URL(
      name === "gateway" ? "/healthz" : "/api/v1/health",
      url,
    );
    while (Date.now() < deadline) {
      try {
        const response = await fetch(endpoint, {
          signal: AbortSignal.timeout(90000),
          redirect: "error",
        });
        if (
          response.ok &&
          (response.headers.get("content-type") ?? "").includes(
            "application/json",
          )
        ) {
          const data = await response.json();
          if (data && typeof data === "object") {
            console.log(`READY ${name}`);
            return true;
          }
        }
      } catch {
        /* A cold instance can take a minute to start. */
      }
      await new Promise((done) => setTimeout(done, 5000));
    }
    console.error(`NOT_READY ${name}`);
    return false;
  }),
);
if (outcomes.some((ok) => !ok)) process.exitCode = 1;
else {
  const response = await fetch(new URL("/api/v1/health", urls.gateway), {
    signal: AbortSignal.timeout(30000),
    redirect: "error",
  });
  const body = await response.json().catch(() => null);
  if (
    !response.ok ||
    !body ||
    !body.data?.upstreams ||
    Object.values(body.data.upstreams).some((state) => state !== "ok")
  ) {
    console.error("Gateway aggregate health failed");
    process.exitCode = 1;
  } else
    console.log(
      "READY gateway aggregate health. Check the service statuses in the response/dashboard before using the demo.",
    );
}
