import assert from "node:assert/strict";
import test from "node:test";
import { SigningService } from "../dist/signing.service.js";

test("recovers names of legacy signed steps only for viewers of the session", async () => {
  const session = {
    id: "session-1",
    contractId: "contract-1",
    organizationId: "BUYER",
    status: "COMPLETED",
    createdByUserId: "u-owner",
    steps: [
      {
        signerUserId: "u-owner",
        signerName: "u-owner",
        status: "SIGNED",
        signedAt: "2026-12-08T15:04:44.639Z",
      },
      {
        signerUserId: "u-supplier",
        signerName: "u-supplier",
        status: "SIGNED",
        signedAt: "2026-12-08T15:06:44.689Z",
      },
    ],
  };
  const auditEntry = (id, displayName, createdAt, recordId = session.id) => ({
    action: "SIGN_STEP",
    resource: "signing",
    recordId,
    createdAt,
    actor: { id, displayName },
  });
  const reads = [];
  const service = new SigningService(
    {
      list: async (collection) => {
        reads.push(collection);
        return collection === "signing"
          ? [session]
          : [
              auditEntry(
                "u-supplier",
                "Other session",
                "2026-12-08T15:06:44.690Z",
                "session-2",
              ),
              auditEntry(
                "u-owner",
                "Nguyễn Văn An",
                "2026-12-08T15:04:44.640Z",
              ),
              auditEntry(
                "u-supplier",
                "Vũ Thanh Hà",
                "2026-12-08T15:06:44.690Z",
              ),
            ];
      },
    },
    {},
  );

  await assert.rejects(
    service.getSession(session.id, { id: "outsider", organizationId: "OTHER" }),
    /SIGNING_ACCESS_DENIED/,
  );
  assert.deepEqual(reads, ["signing"]);
  const result = await service.getSession(session.contractId, {
    id: "u-supplier",
    organizationId: "SUPPLIER",
  });
  assert.deepEqual(
    result.steps.map((step) => step.signerName),
    ["Nguyễn Văn An", "Vũ Thanh Hà"],
  );
  assert.deepEqual(
    session.steps.map((step) => step.signerName),
    ["u-owner", "u-supplier"],
  );
});
