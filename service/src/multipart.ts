import { BadRequestException, PayloadTooLargeException } from "@nestjs/common";
import type { Request } from "express";

export interface UploadedFilePart {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

export interface MultipartResult {
  file?: UploadedFilePart;
  fields: Record<string, string>;
}

/**
 * Lightweight RFC 7578 multipart/form-data parser with early size-limit enforcement
 * so oversized uploads fail fast with 413 FILE_TOO_LARGE without external dependencies.
 */
export async function parseMultipart(
  req: Request,
  maxBytes: number,
): Promise<MultipartResult> {
  const contentType = req.headers["content-type"] ?? "";
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  if (!match) {
    throw new BadRequestException("MULTIPART_REQUIRED");
  }
  const boundary = match[1] ?? match[2];
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes + 64 * 1024) {
      throw new PayloadTooLargeException("FILE_TOO_LARGE");
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks);
  const boundaryBuf = Buffer.from(`--${boundary}`);
  const fields: Record<string, string> = {};
  let file: UploadedFilePart | undefined;

  let pos = raw.indexOf(boundaryBuf);
  while (pos !== -1) {
    const start = pos + boundaryBuf.length;
    if (raw.subarray(start, start + 2).toString() === "--") break;
    const headerStart =
      raw.subarray(start, start + 2).toString() === "\r\n" ? start + 2 : start;
    const headerEnd = raw.indexOf(Buffer.from("\r\n\r\n"), headerStart);
    if (headerEnd === -1) break;

    const headerText = raw.subarray(headerStart, headerEnd).toString("utf8");
    const bodyStart = headerEnd + 4;
    const nextBoundary = raw.indexOf(boundaryBuf, bodyStart);
    if (nextBoundary === -1) break;

    // Strip trailing \r\n before the next boundary.
    const bodyEnd =
      raw.subarray(nextBoundary - 2, nextBoundary).toString() === "\r\n"
        ? nextBoundary - 2
        : nextBoundary;
    const partBody = raw.subarray(bodyStart, bodyEnd);

    const nameMatch = /name="([^"]+)"/i.exec(headerText);
    const filenameMatch = /filename="([^"]*)"/i.exec(headerText);
    const typeMatch = /content-type:\s*([^\r\n;]+)/i.exec(headerText);

    if (filenameMatch) {
      if (partBody.length > maxBytes) {
        throw new PayloadTooLargeException("FILE_TOO_LARGE");
      }
      file = {
        buffer: Buffer.from(partBody),
        originalname: filenameMatch[1] || "document.pdf",
        mimetype: typeMatch ? typeMatch[1].trim() : "application/octet-stream",
        size: partBody.length,
      };
    } else if (nameMatch) {
      fields[nameMatch[1]] = partBody.toString("utf8");
    }
    pos = nextBoundary;
  }

  return { file, fields };
}
