import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomUUID,
  sign,
  type KeyObject,
} from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const algorithm = "Ed25519" as const;

function keyIdentity(key: KeyObject) {
  if (key.asymmetricKeyType !== "ed25519")
    throw new ServiceUnavailableException("AUDIT_ATTESTATION_KEY_UNAVAILABLE");
  return {
    keyId: createHash("sha256")
      .update(key.export({ type: "spki", format: "der" }))
      .digest("hex"),
    algorithm,
    publicKeyPem: key.export({ type: "spki", format: "pem" }).toString(),
  };
}

function keyPath(keyId: string): string {
  return resolve(
    process.env.REPO_ROOT ?? process.cwd(),
    process.env.AUDIT_ATTESTATION_PUBLIC_KEY_DIR ??
      join(
        process.env.TRUST_DIR ?? process.env.DATA_DIR ?? ".data",
        "audit-attestation-keys",
      ),
    `${keyId}.pem`,
  );
}

@Injectable()
export class AuditAttestationsService {
  async attest(digestSha256: string) {
    const privateKeyFile = process.env.AUDIT_ATTESTATION_PRIVATE_KEY_FILE;
    const privateKeyPem = process.env.AUDIT_ATTESTATION_PRIVATE_KEY?.replace(
      /\\n/g,
      "\n",
    );
    if (!privateKeyFile && !privateKeyPem)
      throw new ServiceUnavailableException(
        "AUDIT_ATTESTATION_KEY_UNAVAILABLE",
      );

    try {
      const privateKey = createPrivateKey(
        privateKeyPem ?? (await readFile(privateKeyFile!)),
      );
      const key = keyIdentity(createPublicKey(privateKey));
      // Publish the verification key before returning a signature.
      const destination = keyPath(key.keyId);
      const temporary = `${destination}.${randomUUID()}.tmp`;
      await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
      await writeFile(temporary, key.publicKeyPem, { flag: "wx" });
      try {
        await rename(temporary, destination);
      } finally {
        await rm(temporary, { force: true });
      }

      return {
        signature: sign(
          null,
          Buffer.from(digestSha256, "hex"),
          privateKey,
        ).toString("base64"),
        algorithm,
        keyId: key.keyId,
      };
    } catch {
      throw new ServiceUnavailableException(
        "AUDIT_ATTESTATION_KEY_UNAVAILABLE",
      );
    }
  }

  async publicKey(keyId: string) {
    try {
      const currentPem = process.env.AUDIT_ATTESTATION_PRIVATE_KEY?.replace(
        /\\n/g,
        "\n",
      );
      const current = currentPem
        ? keyIdentity(createPublicKey(createPrivateKey(currentPem)))
        : undefined;
      if (current?.keyId === keyId) return current;
      const key = keyIdentity(createPublicKey(await readFile(keyPath(keyId))));
      if (key.keyId !== keyId)
        throw new ServiceUnavailableException(
          "AUDIT_ATTESTATION_KEY_UNAVAILABLE",
        );
      return key;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        throw new NotFoundException("AUDIT_ATTESTATION_KEY_NOT_FOUND");
      throw new ServiceUnavailableException(
        "AUDIT_ATTESTATION_KEY_UNAVAILABLE",
      );
    }
  }
}
