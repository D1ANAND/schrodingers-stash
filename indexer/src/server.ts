import http from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { config } from "./config.js";
import { runMigrations } from "./db/migrate.js";
import { createApp } from "./app.js";
import { liveEvents, TestnetPoller } from "./ingest/poller.js";
import type { IndexedTransaction } from "./types.js";

async function main() {
  await runMigrations();

  const app = createApp();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (ws: WebSocket) => {
    ws.send(JSON.stringify({ type: "connected", service: "vaultmux-indexer" }));
  });

  liveEvents.on("tx", (tx: IndexedTransaction) => {
    const msg = JSON.stringify({ type: "tx", data: tx });
    for (const client of wss.clients) {
      if (client.readyState === client.OPEN) {
        client.send(msg);
      }
    }
  });

  const poller = new TestnetPoller();
  if (process.env.DISABLE_POLLER !== "true") {
    poller.start();
  }

  server.listen(config.port, "0.0.0.0", () => {
    console.log(`[schrodingers-stash-indexer] listening on http://0.0.0.0:${config.port} (WS: /ws)`);
  });
}

main().catch((err) => {
  console.error("[vaultmux-indexer] fatal startup error:", err);
  process.exit(1);
});
