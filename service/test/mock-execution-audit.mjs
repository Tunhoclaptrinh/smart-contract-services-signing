// Demo consumers for the TV4/TV6 integration points. Run only on the isolated demo broker.
import { createBus, newEvent } from "../../packages/nest-common/dist/index.js";
import { startNotifications } from "./mock-notifications.mjs";

if (!process.env.BUS_URL)
  throw new Error("BUS_URL is required for the demo broker");
const bus = createBus();
const [mode, documentId, organizationId, kind = "INVOICE"] =
  process.argv.slice(2);

if (mode === "request") {
  if (!documentId || !organizationId)
    throw new Error("usage: request documentId organizationId [kind]");
  const evidenceId = `FAKE-EVIDENCE-${documentId}`;
  await bus.publish(
    newEvent({
      type: "verification.requested",
      source: "execution",
      organizationId,
      subject: { resource: "evidence", id: evidenceId },
      data: { evidenceId, documentId, kind },
    }),
  );
  await bus.close();
} else {
  const notifications = startNotifications(
    3000,
    process.env.AUDIT_UPSTREAM ?? "http://audit:3000",
  );
  const imported = new Set();
  const audited = new Set();
  await bus.subscribe(
    "tv3-demo.execution",
    ["contract.activated", "evidence.verified", "evidence.rejected"],
    async ({ event }) => {
      if (event.source !== "signing") throw new Error("Unexpected producer");
      if (event.type === "contract.activated") {
        const pkg = event.data.package;
        if (
          pkg?.schema !== "SCW_CONTRACT_PACKAGE_V1" ||
          !pkg.milestones?.length ||
          !/^[a-f0-9]{64}$/.test(pkg.document?.sha256 ?? "")
        ) {
          throw new Error("Invalid demo contract package");
        }
        if (imported.has(pkg.contract.id)) return;
        imported.add(pkg.contract.id);
        console.log(
          `[TV4 mock] Imported ${pkg.contract.id} with ${pkg.milestones.length} milestone(s)`,
        );
      } else if (event.data.evidenceId) {
        console.log(
          `[TV4 mock] ${event.type} ${event.data.evidenceId} ${event.data.reason ?? ""}`.trimEnd(),
        );
      }
    },
  );
  await bus.subscribe(
    "tv3-demo.audit",
    [
      "signing.step_ready",
      "contract.activated",
      "evidence.verified",
      "evidence.rejected",
    ],
    async ({ event }) => {
      if (event.source !== "signing" || audited.has(event.id)) return;
      audited.add(event.id);
      console.log(`[TV6 mock] ${event.type} ${event.id}`);
      notifications.onEvent(event);
    },
  );
  process.on("SIGTERM", () => {
    notifications.close();
    void bus.close();
  });
}
