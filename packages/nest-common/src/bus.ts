import { Logger } from "@nestjs/common";
import { isEventEnvelope, type EventEnvelope } from "./events";
import { Repository } from "./repository";

/**
 * The event bus between services. Production: RabbitMQ (BUS_URL=amqp://…), one topic exchange
 * `scw.events` routed by event type, one durable queue per consumer, a dead-letter queue
 * `<queue>.dlq` next to it. Tests and single-process runs: the in-memory bus, same semantics.
 *
 * Delivery is at least once; `consume()` makes a consumer idempotent (collection
 * `processed-messages`, keyed by the event id), retries a failing handler `MAX_ATTEMPTS` times and
 * then parks the message in the dead-letter queue, so one bad message never blocks the queue.
 */
export const EXCHANGE = "scw.events";
export const DEAD_LETTER_EXCHANGE = "scw.dlx";
export const MAX_ATTEMPTS = 3;

export interface Delivery {
  event: EventEnvelope;
  attempt: number;
}
export type Handler = (delivery: Delivery) => Promise<void>;

export interface DeadLetterItem {
  id: string;
  type: string;
  lastError: string | null;
  attempts: number;
}

export interface EventBus {
  publish(event: EventEnvelope): Promise<void>;
  /** Listens on `queue` for the given event types (`*` and `#` wildcards as in AMQP). */
  subscribe(queue: string, types: string[], handler: Handler): Promise<void>;
  /** Messages parked after `MAX_ATTEMPTS` failures (or malformed), oldest first. */
  deadLetters(queue: string): Promise<unknown[]>;
  /** Reads dead-letter metadata from `<queue>.dlq` without deleting messages. */
  listDead(queue: string, limit?: number): Promise<DeadLetterItem[]>;
  /**
   * Replays one message from `<queue>.dlq` back to `queue` via the default exchange
   * (routing key = `queue`), avoiding `scw.events` so other consumers do not get duplicates.
   */
  replayDead(queue: string, messageId: string): Promise<boolean>;
  close(): Promise<void>;
}

/** AMQP topic pattern: `*` one word, `#` zero or more words. */
export function topicMatches(pattern: string, type: string): boolean {
  const p = pattern.split(".");
  const t = type.split(".");
  const walk = (i: number, j: number): boolean => {
    if (i === p.length) return j === t.length;
    if (p[i] === "#") return walk(i + 1, j) || (j < t.length && walk(i, j + 1));
    if (j === t.length) return false;
    return (p[i] === "*" || p[i] === t[j]) && walk(i + 1, j + 1);
  };
  return walk(0, 0);
}

interface DeadRecord extends DeadLetterItem {
  raw: unknown;
}

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}

function parseDeadMessage(
  content: Buffer,
  properties?: {
    messageId?: unknown;
    type?: unknown;
    headers?: Record<string, unknown>;
  },
): DeadRecord {
  let raw: unknown;
  try {
    raw = JSON.parse(content.toString("utf8"));
  } catch {
    raw = content.toString("utf8");
  }
  const obj =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  const headers = properties?.headers ?? {};
  const id =
    typeof obj?.id === "string" && obj.id
      ? obj.id
      : typeof properties?.messageId === "string"
        ? properties.messageId
        : "";
  const type =
    typeof obj?.type === "string" && obj.type
      ? obj.type
      : typeof properties?.type === "string"
        ? properties.type
        : "unknown";
  const lastError =
    typeof headers["x-last-error"] === "string"
      ? headers["x-last-error"]
      : null;
  const attempts = Number(headers["x-attempt"] ?? 1);
  return { id, type, lastError, attempts, raw };
}

/** In-process bus with the same retry and dead-letter rules (tests, one-process demos). */
export class MemoryBus implements EventBus {
  private queues = new Map<string, { types: string[]; handler: Handler }>();
  private parked = new Map<string, DeadRecord[]>();
  readonly published: EventEnvelope[] = [];
  async publish(event: EventEnvelope) {
    this.published.push(event);
    for (const [queue, q] of this.queues)
      if (q.types.some((t) => topicMatches(t, event.type)))
        await this.deliver(queue, q.handler, event);
  }
  private async deliver(queue: string, handler: Handler, event: EventEnvelope) {
    let lastError: string | null = null;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        await handler({ event, attempt });
        return;
      } catch (error) {
        lastError = errorMessage(error);
      }
    }
    this.park(queue, {
      id: event.id,
      type: event.type,
      lastError,
      attempts: MAX_ATTEMPTS,
      raw: event,
    });
  }
  private park(queue: string, record: DeadRecord) {
    this.parked.set(queue, [...(this.parked.get(queue) ?? []), record]);
  }
  async subscribe(queue: string, types: string[], handler: Handler) {
    this.queues.set(queue, { types, handler });
  }
  /** Delivers a raw (possibly malformed) message, as a broker would. */
  async deliverRaw(queue: string, raw: unknown) {
    const q = this.queues.get(queue);
    if (!q) return;
    if (!isEventEnvelope(raw)) {
      const obj =
        raw && typeof raw === "object"
          ? (raw as Record<string, unknown>)
          : null;
      this.park(queue, {
        id: typeof obj?.id === "string" ? obj.id : "",
        type: typeof obj?.type === "string" ? obj.type : "unknown",
        lastError: "INVALID_EVENT_ENVELOPE",
        attempts: 1,
        raw,
      });
      return;
    }
    await this.deliver(queue, q.handler, raw);
  }
  async deadLetters(queue: string) {
    return (this.parked.get(queue) ?? []).map((item) => item.raw);
  }
  async listDead(queue: string, limit = 50): Promise<DeadLetterItem[]> {
    const cap = Math.max(0, limit);
    return (this.parked.get(queue) ?? [])
      .slice(0, cap)
      .map(({ id, type, lastError, attempts }) => ({
        id,
        type,
        lastError,
        attempts,
      }));
  }
  async replayDead(queue: string, messageId: string): Promise<boolean> {
    const items = this.parked.get(queue);
    if (!items?.length) return false;
    const index = items.findIndex((item) => item.id === messageId);
    if (index < 0) return false;
    const [target] = items.splice(index, 1);
    await this.deliverRaw(queue, target.raw);
    return true;
  }
  async close() {}
}

type AmqpModule = typeof import("amqplib");
type Channel = import("amqplib").ConfirmChannel;
type GetMessage = import("amqplib").GetMessage;

/** RabbitMQ through amqplib; reconnects on the next call after a dropped connection. */
export class AmqpBus implements EventBus {
  private log = new Logger("Bus");
  private connection?: import("amqplib").ChannelModel;
  private channel?: Channel;
  constructor(private url: string) {}

  private async open(): Promise<Channel> {
    if (this.channel) return this.channel;
    const amqp: AmqpModule = await import("amqplib");
    const connection = await amqp.connect(this.url);
    connection.on("error", () => undefined);
    connection.on("close", () => {
      this.channel = undefined;
      this.connection = undefined;
    });
    const channel = await connection.createConfirmChannel();
    await channel.assertExchange(EXCHANGE, "topic", { durable: true });
    await channel.assertExchange(DEAD_LETTER_EXCHANGE, "topic", {
      durable: true,
    });
    this.connection = connection;
    this.channel = channel;
    return channel;
  }

  async publish(event: EventEnvelope) {
    const channel = await this.open();
    channel.publish(EXCHANGE, event.type, Buffer.from(JSON.stringify(event)), {
      persistent: true,
      messageId: event.id,
      contentType: "application/json",
      type: event.type,
      headers: { "x-attempt": 1 },
    });
    await channel.waitForConfirms();
  }

  private async sendToDlq(
    channel: Channel,
    queue: string,
    message: import("amqplib").ConsumeMessage,
    attempt: number,
    lastError: string,
    meta?: { id?: string; type?: string },
  ) {
    channel.publish(DEAD_LETTER_EXCHANGE, queue, message.content, {
      ...message.properties,
      persistent: true,
      messageId: message.properties.messageId ?? meta?.id,
      type: message.properties.type ?? meta?.type,
      headers: {
        ...message.properties.headers,
        "x-attempt": attempt,
        "x-last-error": lastError,
      },
    });
    await channel.waitForConfirms();
    channel.ack(message);
  }

  async subscribe(queue: string, types: string[], handler: Handler) {
    const channel = await this.open();
    await channel.assertQueue(`${queue}.dlq`, { durable: true });
    await channel.bindQueue(`${queue}.dlq`, DEAD_LETTER_EXCHANGE, queue);
    await channel.assertQueue(queue, {
      durable: true,
      deadLetterExchange: DEAD_LETTER_EXCHANGE,
      deadLetterRoutingKey: queue,
    });
    for (const type of types) await channel.bindQueue(queue, EXCHANGE, type);
    await channel.prefetch(10);
    await channel.consume(queue, async (message) => {
      if (!message) return;
      let event: unknown;
      try {
        event = JSON.parse(message.content.toString("utf8"));
      } catch {
        event = undefined;
      }
      if (!isEventEnvelope(event)) {
        await this.sendToDlq(
          channel,
          queue,
          message,
          1,
          "INVALID_EVENT_ENVELOPE",
        );
        return;
      }
      const attempt = Number(message.properties.headers?.["x-attempt"] ?? 1);
      try {
        await handler({ event, attempt });
        channel.ack(message);
      } catch (error) {
        const lastError = errorMessage(error);
        if (attempt >= MAX_ATTEMPTS) {
          this.log.warn(
            `${queue}: ${event.type} ${event.id} parked after ${attempt} attempts`,
          );
          await this.sendToDlq(channel, queue, message, attempt, lastError, {
            id: event.id,
            type: event.type,
          });
          return;
        }
        // Back of the same queue with the attempt counted; other consumers are not disturbed.
        channel.sendToQueue(queue, message.content, {
          ...message.properties,
          headers: {
            ...message.properties.headers,
            "x-attempt": attempt + 1,
            "x-last-error": lastError,
          },
        });
        await channel.waitForConfirms();
        channel.ack(message);
      }
    });
  }

  private async peekDlq(queue: string, limit: number): Promise<DeadRecord[]> {
    const channel = await this.open();
    await channel.assertQueue(`${queue}.dlq`, { durable: true });
    const cap = Math.max(0, Math.min(limit, 1000));
    const fetched: GetMessage[] = [];
    try {
      while (fetched.length < cap) {
        const message = await channel.get(`${queue}.dlq`, { noAck: false });
        if (!message) break;
        fetched.push(message);
      }
      return fetched.map((message) =>
        parseDeadMessage(message.content, message.properties),
      );
    } finally {
      for (let i = fetched.length - 1; i >= 0; i--)
        channel.nack(fetched[i], false, true);
    }
  }

  async deadLetters(queue: string) {
    return (await this.peekDlq(queue, 100)).map((item) => item.raw);
  }

  async listDead(queue: string, limit = 50): Promise<DeadLetterItem[]> {
    return (await this.peekDlq(queue, limit)).map(
      ({ id, type, lastError, attempts }) => ({
        id,
        type,
        lastError,
        attempts,
      }),
    );
  }

  async replayDead(queue: string, messageId: string): Promise<boolean> {
    const channel = await this.open();
    await channel.assertQueue(`${queue}.dlq`, { durable: true });
    const skipped: GetMessage[] = [];
    let target: GetMessage | undefined;
    try {
      for (let i = 0; i < 1000; i++) {
        const message = await channel.get(`${queue}.dlq`, { noAck: false });
        if (!message) break;
        const meta = parseDeadMessage(message.content, message.properties);
        if (meta.id === messageId) {
          target = message;
          break;
        }
        skipped.push(message);
      }
      if (!target) return false;
      const headers = { ...(target.properties.headers ?? {}) };
      delete headers["x-last-error"];
      headers["x-attempt"] = 1;
      // Default exchange routes directly to `queue` without re-publishing to `scw.events`.
      channel.sendToQueue(queue, target.content, {
        ...target.properties,
        persistent: true,
        headers,
      });
      await channel.waitForConfirms();
      channel.ack(target);
      target = undefined;
      return true;
    } finally {
      if (target) channel.nack(target, false, true);
      for (let i = skipped.length - 1; i >= 0; i--)
        channel.nack(skipped[i], false, true);
    }
  }

  async close() {
    await this.channel?.close().catch(() => undefined);
    await this.connection?.close().catch(() => undefined);
  }
}

/** The bus for this process: BUS_URL (amqp://…) or, when unset, an in-memory bus. */
export function createBus(url = process.env.BUS_URL): EventBus {
  return url ? new AmqpBus(url) : new MemoryBus();
}

/**
 * Subscribes an idempotent consumer: an event already handled (same id) is acknowledged without
 * running the handler again; the handler's own writes and the "handled" mark should go in one
 * `repo.transact` when they must not diverge (the handler receives the repository for that).
 */
export async function consume(
  bus: EventBus,
  repo: Repository,
  options: {
    queue: string;
    types: string[];
    handle: (event: EventEnvelope, attempt: number) => Promise<void>;
  },
) {
  await bus.subscribe(
    options.queue,
    options.types,
    async ({ event, attempt }) => {
      const seen = (await repo.list("processed-messages")).some(
        (m) => m.id === `${options.queue}:${event.id}`,
      );
      if (seen) return;
      await options.handle(event, attempt);
      const now = new Date().toISOString();
      await repo.mutate("processed-messages", (items) => {
        if (!items.some((m) => m.id === `${options.queue}:${event.id}`))
          items.push({
            id: `${options.queue}:${event.id}`,
            version: 1,
            createdAt: now,
            updatedAt: now,
            type: event.type,
          });
      });
    },
  );
}
