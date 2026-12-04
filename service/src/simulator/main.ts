import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomInt,
  randomUUID,
  sign,
} from "node:crypto";
import { readFileSync } from "node:fs";
import {
  DEMO_TOKEN_PIN,
  type DeviceConfirmationMode,
} from "../device-confirmation";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";

/**
 * Simulated remote signing provider (SmartCA / MySign style).
 * Supports fault injection via environment variables:
 * - SIMULATOR_DELAY_MS: artificial delay before answering (e.g. 5000 to trigger 3s timeout)
 * - SIMULATOR_FAIL_RATE: 0..1 probability of returning 503 PROVIDER_UNAVAILABLE
 * - SIMULATOR_MODE: "sync" (immediate SIGNED) | "async" (PENDING until SIMULATOR_AUTO_SIGN_MS)
 */
const PORT = Number(process.env.SIGNER_PORT || process.env.PORT || 3200);
const DELAY_MS = () => Number(process.env.SIMULATOR_DELAY_MS || 0);
const FAIL_RATE = () => Number(process.env.SIMULATOR_FAIL_RATE || 0);
const MODE = () => process.env.SIMULATOR_MODE || "sync";
const AUTO_SIGN_MS = () => Number(process.env.SIMULATOR_AUTO_SIGN_MS || 500);

const caPrivateKey = process.env.SIMULATOR_PRIVATE_KEY_FILE
  ? createPrivateKey(readFileSync(process.env.SIMULATOR_PRIVATE_KEY_FILE))
  : generateKeyPairSync("ed25519").privateKey;
if (caPrivateKey.asymmetricKeyType !== "ed25519")
  throw new Error("Simulator requires an Ed25519 private key");
const caPublicPem = createPublicKey(caPrivateKey)
  .export({ type: "spki", format: "pem" })
  .toString();
const caFingerprint = createHash("sha256").update(caPublicPem).digest("hex");

interface SimTransaction {
  id: string;
  idempotencyKey?: string;
  status: "PENDING" | "SIGNED" | "REJECTED";
  subscriberId: string;
  hash: string;
  channel: string;
  confirmationMode?: DeviceConfirmationMode;
  confirmationCode?: string;
  requiresConfirmation: boolean;
  attempts: number;
  createdAt: string;
  expiresAt: string;
  finishedAt: string | null;
  result?: {
    algorithm: "Ed25519";
    signature: string;
    publicKey: string;
    keyFingerprint: string;
    caFingerprint: string;
  };
}

const transactions = new Map<string, SimTransaction>();
const byIdempotencyKey = new Map<string, SimTransaction>();

function sleep(ms: number) {
  return new Promise((done) => setTimeout(done, ms));
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

async function readJson(
  req: IncomingMessage,
): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function signHash(tx: SimTransaction) {
  const sig = sign(null, Buffer.from(tx.hash, "utf8"), caPrivateKey).toString(
    "base64",
  );
  tx.status = "SIGNED";
  tx.finishedAt = new Date().toISOString();
  tx.result = {
    algorithm: "Ed25519",
    signature: sig,
    publicKey: caPublicPem,
    keyFingerprint: caFingerprint,
    caFingerprint,
  };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);
  url.pathname = url.pathname.replace(/^\/api\/v1\//, "/v1/");

  if (
    req.method === "GET" &&
    (url.pathname === "/health" || url.pathname === "/api/v1/health")
  ) {
    return send(res, 200, {
      success: true,
      data: { status: "ok", service: "simulator" },
    });
  }

  if (req.method === "GET" && url.pathname === "/v1/ca") {
    return send(res, 200, {
      success: true,
      data: {
        commonName: "SCW Simulated CA",
        publicKey: caPublicPem,
        keyFingerprint: caFingerprint,
      },
    });
  }

  const delay = DELAY_MS();
  if (delay > 0) await sleep(delay);

  if (FAIL_RATE() > 0 && Math.random() < FAIL_RATE()) {
    return send(res, 503, {
      status: 503,
      code: "PROVIDER_UNAVAILABLE",
      detail: "Simulated provider failure",
    });
  }

  if (req.method === "POST" && url.pathname === "/v1/signatures") {
    const body = await readJson(req);
    const idempotencyKey =
      typeof req.headers["idempotency-key"] === "string"
        ? req.headers["idempotency-key"]
        : undefined;
    if (idempotencyKey && byIdempotencyKey.has(idempotencyKey)) {
      return send(res, 200, {
        success: true,
        data: byIdempotencyKey.get(idempotencyKey),
      });
    }
    const now = Date.now();
    const confirmationMode = body.confirmationMode;
    if (
      confirmationMode !== undefined &&
      confirmationMode !== "TOKEN_PIN" &&
      confirmationMode !== "APP_APPROVAL" &&
      confirmationMode !== "MESSAGE_OTP"
    ) {
      return send(res, 400, { code: "INVALID_CONFIRMATION_MODE" });
    }
    const tx: SimTransaction = {
      id: randomUUID(),
      idempotencyKey,
      status: "PENDING",
      subscriberId: String(body.subscriberId ?? "unknown"),
      hash: String(body.hash ?? ""),
      channel: String(body.channel ?? "MOBILE_APP"),
      confirmationMode,
      confirmationCode:
        !confirmationMode || confirmationMode === "MESSAGE_OTP"
          ? String(randomInt(1000, 10000))
          : undefined,
      requiresConfirmation:
        Boolean(confirmationMode) || body.requiresConfirmation === true,
      attempts: 0,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 5 * 60 * 1000).toISOString(),
      finishedAt: null,
    };
    if (tx.requiresConfirmation) {
      // Wait for the signer to confirm on the second screen.
    } else if (MODE() === "sync") {
      signHash(tx);
    } else {
      setTimeout(() => {
        if (tx.status === "PENDING") signHash(tx);
      }, AUTO_SIGN_MS()).unref();
    }
    transactions.set(tx.id, tx);
    if (idempotencyKey) byIdempotencyKey.set(idempotencyKey, tx);
    return send(res, tx.status === "SIGNED" ? 200 : 202, {
      success: true,
      data: tx,
    });
  }

  const match = /^\/v1\/signatures\/([^/]+)(\/approve)?$/.exec(url.pathname);
  if (match) {
    const tx = transactions.get(decodeURIComponent(match[1]));
    if (!tx) {
      return send(res, 404, { status: 404, code: "TRANSACTION_NOT_FOUND" });
    }
    if (tx.status === "PENDING" && Date.now() >= Date.parse(tx.expiresAt))
      tx.status = "REJECTED";
    if (req.method === "GET" && !match[2])
      return send(res, 200, { success: true, data: tx });
    if (req.method === "POST" && match[2] && tx.requiresConfirmation) {
      const body = await readJson(req).catch(
        () => ({}) as Record<string, unknown>,
      );
      if (tx.status === "REJECTED")
        return send(res, 409, { code: "DEVICE_CHALLENGE_EXPIRED" });
      if (body.decision === "REJECT") {
        if (tx.status !== "PENDING")
          return send(res, 409, { code: "DEVICE_CHALLENGE_EXPIRED" });
        tx.status = "REJECTED";
        return send(res, 200, { success: true, data: { status: tx.status } });
      }
      const expectedCode =
        tx.confirmationMode === "TOKEN_PIN"
          ? DEMO_TOKEN_PIN
          : tx.confirmationCode;
      const approved =
        tx.confirmationMode === "APP_APPROVAL"
          ? body.decision === "APPROVE"
          : Boolean(expectedCode) && body.code === expectedCode;
      if (!approved) {
        tx.attempts += 1;
        if (tx.attempts >= 5 && tx.status === "PENDING") tx.status = "REJECTED";
        return send(res, 422, { code: "DEVICE_CODE_INVALID" });
      }
      if (tx.status === "PENDING") signHash(tx);
      return send(res, 200, { success: true, data: { status: tx.status } });
    }
  }

  return send(res, 404, { status: 404, code: "NOT_FOUND" });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Signing simulator listening on :${PORT}`);
});
