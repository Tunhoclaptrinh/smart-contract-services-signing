import { ConflictException } from "@nestjs/common";
import { DataSource, EntitySchema, type EntityManager } from "typeorm";
import type { RecordEntity } from "./types";

interface StoredRecord {
  collection: string;
  id: string;
  version: number;
  ord: string;
  doc: object;
}
interface StoredAudit {
  seq: string;
  id: string;
  hash: string;
  prevHash: string;
  recordedAt: Date;
  doc: object;
}
const recordEntity = new EntitySchema<StoredRecord>({
  name: "StoredRecord",
  tableName: "records",
  columns: {
    collection: { type: "text", primary: true },
    id: { type: "text", primary: true },
    version: { type: "integer" },
    ord: { type: "bigint", generated: "increment" },
    doc: { type: "json" },
  },
});
const auditEntity = new EntitySchema<StoredAudit>({
  name: "StoredAudit",
  tableName: "audit_log",
  columns: {
    seq: { type: "bigint", primary: true },
    id: { type: "text", unique: true },
    hash: { type: "text" },
    prevHash: { name: "prev_hash", type: "text" },
    recordedAt: {
      name: "recorded_at",
      type: "timestamptz",
      default: () => "now()",
    },
    doc: { type: "json" },
  },
});

/**
 * PostgreSQL storage (STORAGE_DRIVER=postgres, DATABASE_URL). Idea and triggers adapted from the
 * Contract Smart schema (docs/34_CSDL_CONTRACT_SMART.md §6b.4): the database itself refuses to
 * change the audit log or a recorded event, and checks that every audit entry continues the chain.
 *
 * Records keep their shape as JSON documents (one table, keyed by collection and id) so every
 * handler works unchanged; `json`, not `jsonb`, so a document is stored exactly as written. A
 * store lives in its own schema; a demo reset renames the schema aside, chain and all.
 */
export class PostgresStore {
  private source: DataSource;
  constructor(
    url: string,
    private schema = process.env.PG_SCHEMA ?? "app",
  ) {
    if (!/^[a-z_][a-z0-9_]{0,40}$/.test(schema))
      throw new Error("PG_SCHEMA must be a plain lower-case identifier");
    this.source = new DataSource({
      type: "postgres",
      url,
      schema,
      entities: [recordEntity, auditEntity],
      synchronize: false,
      extra: { max: 5 },
    });
  }
  private get s() {
    return `"${this.schema}"`;
  }

  /** Creates the schema, tables, indexes and guards when missing; safe to run on every start. */
  async init() {
    if (!this.source.isInitialized) await this.source.initialize();
    const s = this.s;
    await this.source.query(`
      CREATE SCHEMA IF NOT EXISTS ${s};
      CREATE TABLE IF NOT EXISTS ${s}.records (
        collection text NOT NULL,
        id text NOT NULL,
        version integer NOT NULL,
        ord bigserial,
        doc json NOT NULL,
        PRIMARY KEY (collection, id)
      );
      CREATE INDEX IF NOT EXISTS records_order ON ${s}.records (collection, ord);
      CREATE UNIQUE INDEX IF NOT EXISTS records_user_email
        ON ${s}.records ((lower(doc->>'email'))) WHERE collection = 'users';
      CREATE UNIQUE INDEX IF NOT EXISTS records_organization_code
        ON ${s}.records ((doc->>'code')) WHERE collection = 'organizations';
      CREATE UNIQUE INDEX IF NOT EXISTS records_draft_code
        ON ${s}.records ((doc->>'code')) WHERE collection = 'contract-drafts';
      CREATE TABLE IF NOT EXISTS ${s}.audit_log (
        seq bigint PRIMARY KEY,
        id text NOT NULL UNIQUE,
        hash text NOT NULL,
        prev_hash text NOT NULL,
        recorded_at timestamptz NOT NULL DEFAULT now(),
        doc json NOT NULL,
        CONSTRAINT audit_doc_matches CHECK (
          doc->>'hash' = hash AND
          doc->>'prevHash' = prev_hash AND
          (doc->>'seq')::bigint = seq AND
          doc->>'id' = id
        )
      );

      -- Each entry continues the chain: next number, linked to the hash of the entry before it.
      CREATE OR REPLACE FUNCTION ${s}.audit_link() RETURNS trigger
      LANGUAGE plpgsql AS $$
      DECLARE last record;
      BEGIN
        EXECUTE format('SELECT seq, hash FROM %I.%I ORDER BY seq DESC LIMIT 1',
          TG_TABLE_SCHEMA, TG_TABLE_NAME) INTO last;
        IF last IS NULL THEN
          IF NEW.seq <> 1 THEN RAISE EXCEPTION 'AUDIT_SEQUENCE_GAP'; END IF;
        ELSIF NEW.seq <> last.seq + 1 THEN
          RAISE EXCEPTION 'AUDIT_SEQUENCE_GAP';
        ELSIF NEW.prev_hash <> last.hash THEN
          RAISE EXCEPTION 'AUDIT_LINK_BROKEN';
        END IF;
        NEW.recorded_at := now();
        RETURN NEW;
      END $$;
      CREATE OR REPLACE TRIGGER audit_log_link BEFORE INSERT ON ${s}.audit_log
        FOR EACH ROW EXECUTE FUNCTION ${s}.audit_link();

      -- Nobody edits or removes the audit log, not even the database owner through the app role.
      CREATE OR REPLACE FUNCTION ${s}.append_only() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        -- Nested: PL/pgSQL does not stop at the first false operand of AND, and only a row of
        -- the records table has a collection.
        IF TG_OP <> 'TRUNCATE' AND TG_TABLE_NAME = 'records' THEN
          IF OLD.collection <> 'events' THEN
            RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
          END IF;
        END IF;
        RAISE EXCEPTION 'APPEND_ONLY_RESOURCE';
      END $$;
      CREATE OR REPLACE TRIGGER audit_log_guard BEFORE UPDATE OR DELETE ON ${s}.audit_log
        FOR EACH ROW EXECUTE FUNCTION ${s}.append_only();
      CREATE OR REPLACE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON ${s}.audit_log
        FOR EACH STATEMENT EXECUTE FUNCTION ${s}.append_only();
      -- A recorded business event is kept as recorded (a wrong one goes through an exception).
      CREATE OR REPLACE TRIGGER events_guard BEFORE UPDATE OR DELETE ON ${s}.records
        FOR EACH ROW EXECUTE FUNCTION ${s}.append_only();
      CREATE OR REPLACE TRIGGER records_no_truncate BEFORE TRUNCATE ON ${s}.records
        FOR EACH STATEMENT EXECUTE FUNCTION ${s}.append_only();
    `);
  }

  /** Round trip to the database, for readiness checks. */
  async ping() {
    await this.source.query("SELECT 1");
  }
  async list(resource: string, manager: EntityManager = this.source.manager) {
    if (resource === "audit")
      return (
        await manager.getRepository(auditEntity).find({ order: { seq: "ASC" } })
      ).map((row) => row.doc as RecordEntity);
    return (
      await manager.getRepository(recordEntity).find({
        where: { collection: resource },
        order: { ord: "ASC" },
      })
    ).map((row) => row.doc as RecordEntity);
  }

  /** The last sealed entry, the one a new entry links to. */
  async head(manager: EntityManager = this.source.manager) {
    const [row] = await manager.getRepository(auditEntity).find({
      order: { seq: "DESC" },
      take: 1,
    });
    return row?.doc as RecordEntity | undefined;
  }

  /** One ORM transaction and advisory lock for records, outbox and sealed audit entries. */
  async transaction<T>(fn: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.source.transaction(async (manager) => {
      await manager.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `sc:${this.schema}`,
      ]);
      return fn(manager);
    });
  }

  /** Writes only the differences, with explicit optimistic version checks. */
  async apply(
    manager: EntityManager,
    collection: string,
    before: RecordEntity[],
    after: RecordEntity[],
  ) {
    const repository = manager.getRepository(recordEntity);
    const old = new Map(before.map((row) => [row.id, row]));
    const kept = new Set(after.map((row) => row.id));
    // Bound batches keep large evaluations within PostgreSQL's parameter limit and avoid one
    // database round trip per row. Every update/delete still checks the version that was read.
    const batchSize = 500;
    const deletes = before.filter((row) => !kept.has(row.id));
    for (let offset = 0; offset < deletes.length; offset += batchSize) {
      const batch = deletes.slice(offset, offset + batchSize);
      const result = await repository.delete(
        batch.map((row) => ({
          collection,
          id: row.id,
          version: Number(row.version ?? 0),
        })),
      );
      if (result.affected !== batch.length)
        throw new ConflictException("VERSION_CONFLICT");
    }
    const inserts: Omit<StoredRecord, "ord">[] = [];
    const updates: { row: RecordEntity; previous: RecordEntity }[] = [];
    for (const row of after) {
      const previous = old.get(row.id);
      if (!previous)
        inserts.push({
          collection,
          id: row.id,
          version: Number(row.version ?? 0),
          doc: row,
        });
      else if (JSON.stringify(previous) !== JSON.stringify(row))
        updates.push({ row, previous });
    }
    for (let offset = 0; offset < updates.length; offset += batchSize) {
      const batch = updates.slice(offset, offset + batchSize);
      const parameters: Record<string, string | number> = {};
      const versionCases: string[] = [];
      const docCases: string[] = [];
      const conditions: string[] = [];
      batch.forEach(({ row, previous }, index) => {
        parameters[`id${index}`] = row.id;
        parameters[`prev${index}`] = Number(previous.version ?? 0);
        parameters[`version${index}`] = Number(row.version ?? 0);
        parameters[`doc${index}`] = JSON.stringify(row);
        versionCases.push(
          `WHEN :id${index} THEN CAST(:version${index} AS integer)`,
        );
        docCases.push(`WHEN :id${index} THEN CAST(:doc${index} AS json)`);
        conditions.push(`(id = :id${index} AND version = :prev${index})`);
      });
      const result = await repository
        .createQueryBuilder()
        .update()
        .set({
          version: () => `CASE id ${versionCases.join(" ")} ELSE version END`,
          doc: () => `CASE id ${docCases.join(" ")} ELSE doc END`,
        })
        .where({ collection })
        .andWhere(`(${conditions.join(" OR ")})`, parameters)
        .execute();
      if (result.affected !== batch.length)
        throw new ConflictException("VERSION_CONFLICT");
    }
    // Multi-row inserts preserve input order; ord is generated by PostgreSQL as before.
    for (let offset = 0; offset < inserts.length; offset += batchSize)
      await repository.insert(inserts.slice(offset, offset + batchSize));
  }

  /** ORM inserts retain JSON key order; existing triggers enforce append-only chain links. */
  async append(manager: EntityManager, entries: RecordEntity[]) {
    if (!entries.length) return;
    await manager.getRepository(auditEntity).insert(
      entries.map((entry) => ({
        seq: String(entry.seq),
        id: entry.id,
        hash: String(entry.hash),
        prevHash: String(entry.prevHash),
        doc: entry,
      })),
    );
  }

  /** Demo reset: the whole schema, chain included, is kept under the archive name. */
  async archive(name: string) {
    const archive = name.toLowerCase().replace(/[^a-z0-9_]/g, "_");
    await this.source.query(`ALTER SCHEMA ${this.s} RENAME TO "${archive}"`);
    await this.init();
  }

  close() {
    if (this.source.isInitialized) return this.source.destroy();
  }
}
