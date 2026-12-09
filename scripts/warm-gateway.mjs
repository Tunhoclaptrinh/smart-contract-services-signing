// One operator-provided URL wakes and verifies the seven configured upstreams through gateway health.
import { pathToFileURL } from "node:url";
const required = [
  "identity",
  "contract",
  "signing",
  "execution",
  "decision",
  "payment",
  "audit",
];
export async function warmGateway(
  origin,
  {
    timeoutMs = 300000,
    intervalMs = 5000,
    fetchImpl = fetch,
    log = console.log,
  } = {},
) {
  const base = new URL(origin);
  if (
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    base.pathname !== "/" ||
    base.hostname.endsWith(".invalid") ||
    /YOUR-/i.test(base.hostname)
  )
    throw new Error("Use the HTTPS gateway origin only");
  const deadline = Date.now() + timeoutMs;
  let previous = "";
  while (Date.now() < deadline) {
    try {
      const response = await fetchImpl(new URL("/api/v1/health", base), {
        signal: AbortSignal.timeout(
          Math.max(1, Math.min(90000, deadline - Date.now())),
        ),
        redirect: "error",
      });
      if (
        response.ok &&
        (response.headers.get("content-type") ?? "").includes(
          "application/json",
        )
      ) {
        const body = await response.json();
        const states = body?.data?.upstreams;
        if (
          body?.success === true &&
          body?.data?.service === "gateway" &&
          states &&
          typeof states === "object"
        ) {
          if (required.some((name) => states[name] === "not-configured"))
            throw new Error(
              "Gateway is missing upstream URLs; fix Render env and redeploy gateway",
            );
          const summary = required
            .map(
              (name) =>
                `${name}:${typeof states[name] === "string" ? states[name] : "missing"}`,
            )
            .join(" ");
          if (summary !== previous) {
            log(summary);
            previous = summary;
          }
          if (
            Object.keys(states).length === required.length &&
            required.every((name) => states[name] === "ok")
          ) {
            log("READY all 7 upstreams through gateway");
            return true;
          }
        }
      }
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.startsWith("Gateway is missing")
      )
        throw error;
      // Cold-start HTML, temporary network errors and timeouts are retried within the operator's budget.
    }
    await new Promise((done) =>
      setTimeout(
        done,
        Math.max(0, Math.min(intervalMs, deadline - Date.now())),
      ),
    );
  }
  throw new Error(
    "Not all seven services became ready within the wait budget; inspect Render logs/quota and retry manually",
  );
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (!process.argv[2])
    throw new Error(
      "Usage: node scripts/warm-gateway.mjs https://YOUR-GATEWAY.onrender.com",
    );
  try {
    await warmGateway(process.argv[2]);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
