// Real RabbitMQ dead-letter and replay test (runs when BUS_URL is set, e.g. in CI stack job).
import { test } from "node:test";
import assert from "node:assert/strict";
import amqp from "amqplib";
import {
  AmqpBus,
  MAX_ATTEMPTS,
  isEventEnvelope,
  newEvent,
} from "../dist/index.js";

const BUS_URL = process.env.BUS_URL;

async function waitFor(fn, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() >= deadline)
      throw new Error("Timed out waiting for condition");
    await new Promise((r) => setTimeout(r, 100));
  }
}

test(
  "real RabbitMQ: failing consumer parks in DLQ after 3 attempts, listDead reads without deleting, replayDead returns to original queue only",
  { skip: !BUS_URL && "BUS_URL is not set" },
  async () => {
    const suffix = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const queue = `ci.dlq.test.${suffix}`;
    const otherQueue = `ci.dlq.other.${suffix}`;
    const eventType = "ci.dlq_probe";
    const bus = new AmqpBus(BUS_URL);
    let shouldFail = true;
    let attemptsSeen = 0;
    const primaryHandled = [];
    const otherHandled = [];

    try {
      await bus.subscribe(queue, [eventType], async ({ event }) => {
        if (shouldFail) {
          attemptsSeen++;
          throw new Error("boom-real-rabbit");
        }
        primaryHandled.push(event.id);
      });
      await bus.subscribe(otherQueue, [eventType], async ({ event }) => {
        otherHandled.push(event.id);
      });

      const ev = newEvent({
        type: eventType,
        source: "audit",
        subject: { resource: "test", id: suffix },
        data: { probe: true },
      });
      assert.ok(isEventEnvelope(ev));
      await bus.publish(ev);

      const parked = await waitFor(async () => {
        const items = await bus.listDead(queue, 10);
        return items.length === 1 ? items : null;
      });
      assert.equal(attemptsSeen, MAX_ATTEMPTS);
      assert.deepEqual(parked, [
        {
          id: ev.id,
          type: eventType,
          lastError: "boom-real-rabbit",
          attempts: MAX_ATTEMPTS,
        },
      ]);
      // listDead must not delete the message from <queue>.dlq.
      assert.equal((await bus.listDead(queue, 10)).length, 1);
      assert.deepEqual(otherHandled, [ev.id]);

      shouldFail = false;
      assert.equal(await bus.replayDead(queue, "non-existent"), false);
      assert.equal(await bus.replayDead(queue, ev.id), true);

      await waitFor(() => primaryHandled.length === 1);
      assert.deepEqual(primaryHandled, [ev.id]);
      assert.deepEqual(await bus.listDead(queue, 10), []);
      // replayDead uses the default exchange, so otherQueue must not receive a duplicate.
      await new Promise((r) => setTimeout(r, 300));
      assert.deepEqual(otherHandled, [ev.id]);
    } finally {
      await bus.close();
      const conn = await amqp.connect(BUS_URL);
      const ch = await conn.createChannel();
      for (const q of [queue, `${queue}.dlq`, otherQueue, `${otherQueue}.dlq`])
        await ch.deleteQueue(q).catch(() => undefined);
      await ch.close();
      await conn.close();
    }
  },
);
