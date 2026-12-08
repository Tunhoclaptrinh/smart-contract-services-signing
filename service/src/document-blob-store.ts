import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import pg from "pg";

/** Immutable document bytes owned by Signing; metadata and access rules remain in DocumentsService. */
export class DocumentBlobStore {
  private pool?: pg.Pool;
  private ready?: Promise<void>;
  private readonly schema = process.env.PG_SCHEMA ?? "signing";
  private readonly driver = process.env.DOCUMENT_STORAGE_DRIVER ?? "file";

  constructor() {
    if (!["file", "postgres"].includes(this.driver))
      throw new Error("UNKNOWN_DOCUMENT_STORAGE_DRIVER");
    if (!/^[a-z_][a-z0-9_]{0,40}$/.test(this.schema))
      throw new Error("INVALID_DOCUMENT_SCHEMA");
    if (this.driver === "postgres") {
      if (!process.env.DATABASE_URL)
        throw new Error("DATABASE_URL is required");
      this.pool = new pg.Pool({
        connectionString: process.env.DATABASE_URL,
        max: 2,
        idleTimeoutMillis: 10000,
        connectionTimeoutMillis: 30000,
      });
      // Neon can close idle connections on suspend. The pool removes them and reconnects on use.
      this.pool.on("error", () => {});
    }
  }
  private file(id: string) {
    if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error("INVALID_DOCUMENT_ID");
    return resolve(
      process.env.REPO_ROOT || process.cwd(),
      process.env.DATA_DIR ?? ".data",
      "uploads",
      id,
    );
  }
  private async init() {
    this.ready ??= this.pool!.query(
      `CREATE SCHEMA IF NOT EXISTS "${this.schema}";
      CREATE TABLE IF NOT EXISTS "${this.schema}".document_blobs (
        id uuid PRIMARY KEY, body bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
      )`,
    )
      .then(() => undefined)
      .catch((error: unknown) => {
        this.ready = undefined;
        throw error;
      });
    await this.ready;
  }
  private async query<T extends pg.QueryResultRow = Record<string, unknown>>(
    sql: string,
    values: unknown[],
  ) {
    await this.init();
    try {
      return await this.pool!.query<T>(sql, values);
    } catch (error) {
      if (
        typeof error !== "object" ||
        error === null ||
        !("code" in error) ||
        error.code !== "42P01"
      )
        throw error;
      // Repository archive/reset renames the whole schema, including blobs. Recreate only the live table.
      this.ready = undefined;
      await this.init();
      return this.pool!.query<T>(sql, values);
    }
  }
  async put(id: string, bytes: Buffer) {
    if (!this.pool) {
      const path = this.file(id);
      await mkdir(resolve(path, ".."), { recursive: true });
      await writeFile(path, bytes, { flag: "wx" });
      return;
    }
    await this.query(
      `INSERT INTO "${this.schema}".document_blobs (id, body) VALUES ($1, $2)`,
      [id, bytes],
    );
  }
  async get(id: string): Promise<Buffer> {
    if (!this.pool) return readFile(this.file(id));
    const { rows } = await this.query<{ body: Buffer }>(
      `SELECT body FROM "${this.schema}".document_blobs WHERE id = $1`,
      [id],
    );
    if (!rows[0]) throw new Error("DOCUMENT_BLOB_NOT_FOUND");
    return rows[0].body;
  }
  async close() {
    await this.pool?.end();
  }
}
