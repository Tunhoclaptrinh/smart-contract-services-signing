import { createServer, request } from "node:http";
import {
  bearerToken,
  verifyActorTokenAsync,
} from "../../packages/nest-common/dist/index.js";

export function startNotifications(port, auditUrl) {
  const streams = new Map();
  const cursors = new Map();
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, "http://demo").pathname;
    if (
      ![
        "/api/v1/notifications/stream",
        "/api/v1/notifications/cursor",
      ].includes(path)
    ) {
      const upstream = request(
        new URL(req.url, auditUrl),
        { method: req.method, headers: req.headers },
        (answer) => {
          res.writeHead(answer.statusCode, answer.headers);
          answer.pipe(res);
        },
      );
      upstream.on("error", () => {
        res.writeHead(502);
        res.end();
      });
      req.pipe(upstream);
      return;
    }

    const json = (status, payload) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    };
    let actor;
    try {
      ({ actor } = await verifyActorTokenAsync(
        bearerToken(req.headers.authorization),
      ));
    } catch {
      return json(401, { code: "INVALID_SESSION" });
    }
    if (path.endsWith("/stream") && req.method === "GET") {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
      });
      res.write("event: ready\ndata: {}\n\n");
      streams.set(res, actor);
      const heartbeat = setInterval(() => res.write(": keepalive\n\n"), 3000);
      res.on("close", () => {
        streams.delete(res);
        clearInterval(heartbeat);
      });
      return;
    }
    if (path.endsWith("/cursor") && req.method === "GET")
      return json(200, {
        success: true,
        data: { seenAt: cursors.get(actor.id) ?? null },
      });
    if (path.endsWith("/cursor") && req.method === "PUT") {
      let timestamp;
      try {
        let raw = "";
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 2048)
            return json(413, { code: "PAYLOAD_TOO_LARGE" });
        }
        timestamp = Date.parse(JSON.parse(raw).seenAt);
      } catch {
        return json(400, { code: "INVALID_SEEN_AT" });
      }
      if (!Number.isFinite(timestamp))
        return json(400, { code: "INVALID_SEEN_AT" });
      const seenAt = new Date(
        Math.max(timestamp, Date.parse(cursors.get(actor.id) ?? "1970-01-01")),
      ).toISOString();
      cursors.set(actor.id, seenAt);
      emit(["notification-cursors"], (viewer) => viewer.id === actor.id);
      return json(200, { success: true, data: { seenAt } });
    }
    return json(405, { code: "METHOD_NOT_ALLOWED" });
  });
  server.listen(port, "0.0.0.0");

  function emit(resources, matches) {
    const frame = `event: change\ndata: ${JSON.stringify({ resources })}\n\n`;
    for (const [reply, actor] of streams) {
      if (matches(actor)) reply.write(frame);
    }
  }
  return {
    onEvent(event) {
      const parties = event.data.package?.parties;
      emit(
        [event.type.startsWith("evidence.") ? "verifications" : "signing"],
        (actor) =>
          [
            event.organizationId,
            parties?.buyer?.id,
            parties?.supplier?.id,
          ].includes(actor.organizationId),
      );
    },
    close() {
      for (const reply of streams.keys()) reply.end();
      server.close();
    },
  };
}
