import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const pdf = readFileSync(new URL("./fixtures/FAKE-C-004.pdf", import.meta.url));
const digestOf = (bytes) => createHash("sha256").update(bytes).digest("hex");

export const evidenceSamples = [
  ["valid", null, () => ({})],
  [
    "invalid-signature",
    "SIGNATURE_INVALID",
    () => ({ signatureDigest: "0".repeat(64) }),
  ],
  [
    "expired-certificate",
    "CERTIFICATE_EXPIRED",
    () => ({ certificateValidUntil: "2026-01-01T00:00:00Z" }),
  ],
  [
    "revoked-certificate",
    "CERTIFICATE_REVOKED",
    () => ({ revokedAt: "2026-10-01T00:00:00Z" }),
  ],
  [
    "invalid-timestamp",
    "TIMESTAMP_INVALID",
    () => ({ timestampAt: "2026-10-01T00:00:00Z" }),
  ],
  ["missing-invoice", "INVOICE_NOT_FOUND", () => ({ invoiceFound: false })],
].map(([name, expectedReason, overrides]) => {
  const bytes = Buffer.concat([
    pdf,
    Buffer.from(`\n% TV3 evidence fixture: ${name}\n`),
  ]);
  const digest = digestOf(bytes);
  return {
    name,
    bytes,
    digest,
    expectedReason,
    evidence: {
      signatureDigest: digest,
      timestampDigest: digest,
      signedAt: "2026-11-15T10:00:00Z",
      timestampAt: "2026-11-15T10:00:01Z",
      certificateValidFrom: "2026-01-01T00:00:00Z",
      certificateValidUntil: "2026-12-31T23:59:59Z",
      invoiceFound: true,
      ...overrides(),
    },
  };
});

export const evidenceFixtures = Object.fromEntries(
  evidenceSamples.map(({ digest, evidence }) => [digest, evidence]),
);

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  if (process.argv[2]) {
    mkdirSync(process.argv[2], { recursive: true });
    for (const { name, bytes } of evidenceSamples) {
      writeFileSync(resolve(process.argv[2], `${name}.pdf`), bytes);
    }
  }
  console.log(JSON.stringify(evidenceFixtures));
}
