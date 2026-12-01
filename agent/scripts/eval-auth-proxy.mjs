#!/usr/bin/env node
// Local sidecar proxy for `run-evals.sh`.
//
// The agent is reachable only through WebAPI (/WebAPI/trex/pythia), which
// requires a signed-in user. `eve eval --url` sends no Authorization header,
// so this forwards eve's requests there with the WebAPI bearer run-evals.sh
// obtained by logging in.
import http from "node:http";

const PORT = Number(process.env.EVAL_PROXY_PORT || 8901);
const UPSTREAM = process.env.EVAL_PROXY_UPSTREAM ||
  "http://localhost:8080/WebAPI/trex/pythia";
const BEARER = process.env.EVAL_PROXY_BEARER;

if (!BEARER) {
  console.error(
    "eval-auth-proxy: EVAL_PROXY_BEARER is required (a WebAPI login token) — refusing to start",
  );
  process.exit(1);
}

const upstreamUrl = new URL(UPSTREAM);

const basePath = upstreamUrl.pathname.replace(/\/$/, "");

// Hop-by-hop headers must not be forwarded across a proxy hop (RFC 7230 §6.1).
const HOP_BY_HOP = new Set([
  "connection",
  "transfer-encoding",
  "keep-alive",
  "upgrade",
]);

function stripHopByHop(headers) {
  const copy = { ...headers };
  for (const name of HOP_BY_HOP) delete copy[name];
  return copy;
}

const server = http.createServer((req, res) => {
  const target = new URL(basePath + req.url, upstreamUrl.origin);
  const headers = {
    ...stripHopByHop(req.headers),
    host: upstreamUrl.host,
    authorization: `Bearer ${BEARER}`,
  };

  let upstreamRes;

  const upstreamReq = http.request(
    target,
    { method: req.method, headers },
    (upstream) => {
      upstreamRes = upstream;
      res.writeHead(upstream.statusCode || 502, stripHopByHop(upstream.headers));
      upstream.pipe(res);

      // A dropped upstream connection mid-response must not crash the
      // sidecar — contain the damage to this one request/response pair.
      upstream.on("error", (err) => {
        console.error(`eval-auth-proxy: upstream response error: ${err.message}`);
        res.destroy(err);
      });
    },
  );

  upstreamReq.on("error", (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { "content-type": "text/plain" });
    }
    res.end(`eval-auth-proxy: upstream error: ${err.message}`);
  });

  // A client aborting mid-request (e.g. NDJSON body cut short) must not
  // crash the sidecar and take every remaining eval down with it.
  req.on("error", (err) => {
    console.error(`eval-auth-proxy: client request error: ${err.message}`);
    upstreamReq.destroy(err);
  });

  res.on("error", (err) => {
    console.error(`eval-auth-proxy: client response error: ${err.message}`);
    upstreamRes?.destroy(err);
  });

  req.pipe(upstreamReq);
});

server.listen(PORT, "127.0.0.1", () => {
  console.error(
    `eval-auth-proxy: listening on 127.0.0.1:${PORT} -> ${UPSTREAM}`,
  );
});
