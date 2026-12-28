import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { fileURLToPath } from "node:url";
import { info, lines } from "./fixture.mjs";
test("SDK subprocess asks and follows up through a restricted endpoint", async (t) => {
  let active = false;
  const web = createServer((req, res) => {
    assert.equal(req.headers.authorization, "Bearer fixture");
    if (req.url.endsWith("/info"))
      return res.end(JSON.stringify(active ? info() : {}));
    if (req.url.includes("/stream?")) {
      res.setHeader("x-eve-stream-version", "27");
      return res.end(lines());
    }
    res.end(JSON.stringify({ sessionId: "s", deliveryId: "delivery_a" }));
  });
  await new Promise((r) => web.listen(0, "127.0.0.1", r));
  t.after(() => web.close());
  const client = new Client({ name: "fixture", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [
        process.env.PACKED_CLI ||
          fileURLToPath(new URL("../src/cli.mjs", import.meta.url)),
      ],
      env: {
        PYTHIA_TOKEN: "fixture",
        PYTHIA_URL: "http://127.0.0.1:" + web.address().port,
      },
    }),
  );
  t.after(() => client.close());
  assert.equal((await client.listTools()).tools.length, 5);
  const ask = {
    name: "pythia_ask",
    arguments: { message: "compare", requestId: "1" },
  };
  assert.equal((await client.callTool(ask)).isError, true);
  active = true;
  const result = await client.callTool(ask);
  assert.equal(result.structuredContent?.answer, "αβ", JSON.stringify(result));
  const next = await client.callTool({
    name: "pythia_follow_up",
    arguments: {
      conversationId: result.structuredContent.conversationId,
      message: "continue",
      requestId: "2",
    },
  });
  assert.equal(next.structuredContent.answer, "αβ");
  const closed = await client.callTool({
    name: "pythia_close",
    arguments: { conversationId: result.structuredContent.conversationId },
  });
  assert.equal(closed.structuredContent.status, "closed");
});
