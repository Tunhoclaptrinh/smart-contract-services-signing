// Creates only explicitly labelled TV3 fixtures through the real signing APIs.
import { readFile } from "node:fs/promises";
const base = process.env.TV3_API_URL ?? "http://127.0.0.1:3400/api/v1";
async function request(path, options = {}) {
  const response = await fetch(base + path, options);
  const json = await response.json();
  if (!response.ok) throw new Error(`${response.status} ${json.code ?? path}`);
  return json.data;
}
const login = (email) =>
  request("/auth/demo-login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email }),
  });
const buyer = await login("owner@novaan.vn");
const supplier = await login("supplier@phuminh.vn");
const headers = { authorization: `Bearer ${buyer.accessToken ?? buyer.token}` };
const sessions = await request("/signing-sessions", { headers });
for (const [index, title] of [
  "Website delivery",
  "Maintenance service",
  "Software implementation",
  "Full Vietnamese contract document",
].entries()) {
  const contractId = `FAKE-C-00${index + 1}`;
  const existing = sessions.find(
    (session) => session.contractId === contractId,
  );
  if (existing) {
    console.log(`${contractId}: existing ${existing.id}`);
    continue;
  }
  const text = `BT /F1 16 Tf 40 760 Td (TV3 DEMO - ${title} - ${contractId}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [];
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf +=
    "xref\n0 6\n0000000000 65535 f \n" +
    offsets
      .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
      .join("") +
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const form = new FormData();
  form.append(
    "file",
    new Blob(
      [
        contractId === "FAKE-C-004"
          ? await readFile(
              new URL("./fixtures/FAKE-C-004.pdf", import.meta.url),
            )
          : pdf,
      ],
      { type: "application/pdf" },
    ),
    `${contractId}.pdf`,
  );
  form.append("contractId", contractId);
  const document = await request("/documents", {
    method: "POST",
    headers,
    body: form,
  });
  const people =
    index === 1 ? [supplier.user, buyer.user] : [buyer.user, supplier.user];
  const session = await request("/signing-sessions", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({
      contractId,
      documentId: document.id,
      signers: people.map((user, i) => ({
        stepNo: i + 1,
        signerUserId: user.id,
        signerName: user.displayName,
        party: user.id === buyer.user.id ? "BUYER" : "SUPPLIER",
        organizationId: user.organizationId,
      })),
    }),
  });
  console.log(`${contractId}: created ${session.id}`);
}
console.log(
  "Demo data ready. Open the home page in the frontend connected to " + base,
);
