import { readFileSync } from "node:fs";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, type PDFPage } from "pdf-lib";
import type { ContractPackageV1 } from "@sc/nest-common";
import type { SigningSessionRecord } from "./signing.service";

const fontFiles = ["latin", "vietnamese", "latin-ext"].map((subset) =>
  readFileSync(
    require.resolve(
      `@fontsource/noto-sans/files/noto-sans-${subset}-400-normal.woff`,
    ),
  ),
);

async function pdfTextWriter(pdf: PDFDocument) {
  pdf.registerFontkit(fontkit);
  const fonts = await Promise.all(fontFiles.map((font) => pdf.embedFont(font)));
  const characterSets = fonts.map((font) => new Set(font.getCharacterSet()));
  const margin = 56;
  const lineHeight = 19;
  let page: PDFPage;
  let y = 0;

  function line(text: string, size = 11) {
    const parts = text.normalize("NFC").match(/\S+\s*|\s+/gu) ?? [];
    let x = margin;
    function advance() {
      if (!page || y < margin + lineHeight) {
        page = pdf.addPage([595.28, 841.89]);
        y = page.getHeight() - margin;
      }
      x = margin;
      y -= lineHeight;
    }
    advance();
    for (const part of parts) {
      const runs: { fontIndex: number; text: string }[] = [];
      for (const character of part) {
        let fontIndex = characterSets.findIndex((set) =>
          set.has(character.codePointAt(0)!),
        );
        if (fontIndex === -1) fontIndex = 0;
        const previous = runs.at(-1);
        if (previous?.fontIndex === fontIndex) previous.text += character;
        else runs.push({ fontIndex, text: character });
      }
      const width = runs.reduce(
        (sum, run) =>
          sum + fonts[run.fontIndex].widthOfTextAtSize(run.text, size),
        0,
      );
      if (x > margin && x + width > page!.getWidth() - margin) advance();
      for (const run of runs) {
        const font = fonts[run.fontIndex];
        page!.drawText(run.text, { x, y, font, size });
        x += font.widthOfTextAtSize(run.text, size);
      }
    }
  }
  return line;
}

export async function renderContractPdf(
  contractId: string,
  snapshot?: Partial<ContractPackageV1>,
) {
  const pdf = await PDFDocument.create();
  const line = await pdfTextWriter(pdf);
  const contract = snapshot?.contract;
  const title = contract?.title ?? "Hợp đồng mô phỏng";
  pdf.setTitle(title);
  if (snapshot?.ruleSet && snapshot.parties)
    pdf.setSubject(
      `${snapshot.parties.buyer.name} — ${snapshot.parties.supplier.name} · ${snapshot.ruleSet.id}@${snapshot.ruleSet.version}`,
    );
  line("HỢP ĐỒNG", 17);
  line(title, 14);
  line(`Mã hợp đồng: ${contract?.code ?? contractId}`);
  if (!contract) line("Tài liệu mẫu phục vụ kiểm thử ký.");
  line(`Bên mua: ${snapshot?.parties?.buyer.name ?? "Bên mua mẫu"}`);
  line(
    `Nhà cung cấp: ${snapshot?.parties?.supplier.name ?? "Nhà cung cấp mẫu"}`,
  );
  if (contract) {
    line(`Loại hợp đồng: ${contract.type}`);
    line(`Giá trị hợp đồng: ${contract.valueVnd} VND`);
    line(`Thời hạn: ${contract.start} đến ${contract.end}`);
    line(`Chính sách phê duyệt chi: ${contract.approvalPolicy}`);
    if (snapshot?.ruleSet)
      line(
        `Bộ luật: ${snapshot.ruleSet.id} · phiên bản ${snapshot.ruleSet.version}`,
      );
    if (contract.legalProfile) line(`Hồ sơ pháp lý: ${contract.legalProfile}`);
  }
  if (snapshot?.milestones?.length) {
    line("");
    line("MỐC THANH TOÁN", 13);
    for (const milestone of snapshot.milestones) {
      line(
        `${milestone.sequence}. ${milestone.type} · hạn ${milestone.due} · ${milestone.percent}% · ${milestone.plannedVnd} VND`,
      );
      if (milestone.requiredEvents.length)
        line(`Chứng từ: ${milestone.requiredEvents.join(", ")}`);
      if (milestone.approvalRoles.length)
        line(`Phê duyệt: ${milestone.approvalRoles.join(", ")}`);
    }
  }
  line("");
  line(
    "ĐẠI DIỆN BÊN MUA                              ĐẠI DIỆN NHÀ CUNG CẤP",
    11,
  );
  return Buffer.from(await pdf.save());
}

export async function renderSignedPdf(
  bytes: Buffer,
  session: SigningSessionRecord,
  sealedAt: string,
) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const line = await pdfTextWriter(pdf);
  const sealedDate = new Date(sealedAt);
  const formatTime = new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "short",
    timeStyle: "medium",
    timeZone: "Asia/Ho_Chi_Minh",
  });
  const contractCode =
    session.contractSnapshot?.contract?.code ?? session.contractId;
  line("BẰNG CHỨNG CHỮ KÝ MÔ PHỎNG", 16);
  line(`Mã hợp đồng: ${contractCode}`);
  for (const step of session.steps) {
    line("");
    const party = step.party === "BUYER" ? "Bên mua" : "Nhà cung cấp";
    const name = step.signerName?.trim();
    line(
      `${step.stepNo}. ${name && name !== step.signerUserId ? `${name} · ${party}` : party}`,
      13,
    );
    const signedAt = new Date(step.signedAt ?? sealedAt);
    line(`Đã ký ${formatTime.format(signedAt)} (giờ Việt Nam)`);
  }
  line("");
  line("Có thể kiểm tra bản PDF này trên hệ thống Smart Contract Workflow.");
  pdf.setModificationDate(sealedDate);
  await pdf.attach(
    Buffer.from(
      JSON.stringify({
        mode: "SIMULATED",
        contractId: session.contractId,
        sessionId: session.id,
        documentSha256: session.documentSha256,
        steps: session.steps,
      }),
    ),
    "signature-evidence.json",
    {
      mimeType: "application/json",
      creationDate: sealedDate,
      modificationDate: sealedDate,
    },
  );
  return Buffer.from(await pdf.save());
}
