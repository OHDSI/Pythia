#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { Backend, Conversations } from "./adapter.mjs";
import { server } from "./server.mjs";
const backend = new Backend(
  process.env.PYTHIA_URL,
  process.env.PYTHIA_TOKEN,
  fetch,
  process.env.PYTHIA_DRAFTS === "1",
  process.env.PYTHIA_SOURCE,
);
const state = new Conversations();
serveStdio(() => server(backend, state));
