import { createServer } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { readFileSync } from "node:fs";
import { hosted } from "./http.mjs";
const cfg = JSON.parse(readFileSync(process.env.PYTHIA_HTTP_CONFIG, "utf8"));
const handle = hosted(cfg, {
  observe:
    cfg.turnMetrics === true
      ? (event) => console.error(JSON.stringify(event))
      : undefined,
});
createServer({ requestTimeout: 20000 }, async (req, res) => {
  try {
    const url = new URL(req.url, cfg.resource);
    if (url.origin !== new URL(cfg.resource).origin) {
      res.writeHead(400).end();
      return;
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      if ((size += chunk.length) > 65536) {
        res.writeHead(413).end();
        return;
      }
      chunks.push(chunk);
    }
    const response = await handle(
      new Request(url, {
        method: req.method,
        headers: req.headers,
        body: size ? Buffer.concat(chunks) : undefined,
      }),
    );
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) await pipeline(Readable.fromWeb(response.body), res);
    else res.end();
  } catch {
    if (!res.headersSent) res.writeHead(400);
    res.end();
  }
}).listen(cfg.port || 8181, "127.0.0.1");
