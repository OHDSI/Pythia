import { createHash, randomUUID } from "node:crypto";
import { tools, vocabulary } from "../profile.mjs";

const fail = (code) => {
  throw new Error(code);
};
export class Backend {
  constructor(url, token, request = fetch, drafts = false, sourceKey) {
    this.sourceKey = sourceKey;
    this.drafts = drafts;
    const base = new URL(url);
    if (
      (base.protocol !== "https:" &&
        !(
          base.protocol === "http:" &&
          ["127.0.0.1", "localhost"].includes(base.hostname)
        )) ||
      base.username ||
      base.password ||
      base.search ||
      base.hash ||
      !token
    )
      fail("configuration");
    this.base = base.href.replace(/\/$/, "") + "/eve/v1/";
    this.token = token;
    this.request = request;
  }
  async call(path, body) {
    const res = await this.request(this.base + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + this.token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      fail([401, 403].includes(res.status) ? "denied" : "upstream");
    }
    return res;
  }
  allowedTools() {
    return [
      ...tools,
      ...(this.drafts ? ["draft_cohort"] : []),
      ...(this.sourceKey ? vocabulary : []),
    ];
  }
  async check() {
    const info = await (await this.call("info")).json();
    const list = info.tools?.static;
    const allowed = this.allowedTools();
    if (this.sourceKey) {
      const suffix = "/trex/pythia/headless/eve/v1/";
      if (
        !this.base.endsWith(suffix) ||
        !/^[A-Za-z0-9_-]{1,100}$/.test(this.sourceKey)
      )
        fail("configuration");
      const response = await this.request(
        this.base.slice(0, -suffix.length) + "/source/sources",
        {
          headers: { Authorization: "Bearer " + this.token },
          redirect: "error",
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!response.ok) fail("denied");
      const sources = await response.json();
      if (
        !Array.isArray(sources) ||
        !sources.some((s) => s.sourceKey === this.sourceKey)
      )
        fail("denied");
    }
    if (
      info.agent?.name !== "pythia-headless" ||
      info.capabilities?.ownerBoundSessions !== true ||
      !Array.isArray(list) ||
      list.length !== allowed.length ||
      allowed.some(
        (name) =>
          !list.some((t) => t.name === name && t.hasExecute && !t.clientOnly),
      )
    )
      fail("unsupported_profile");
  }
  async start(id, message, draft) {
    const response = await this.call(
      id ? "session/" + encodeURIComponent(id) : "session",
      {
        message,
        metadata: {
          ...(draft ? { draft } : {}),
          ...(this.sourceKey ? { sourceKey: this.sourceKey } : {}),
        },
      },
    );
    const data = await response.json();
    if (!data.deliveryId || !(id || data.sessionId)) fail("indeterminate");
    return { session: id || data.sessionId, delivery: data.deliveryId };
  }
  async cancel(session) {
    return (
      await this.call("session/" + encodeURIComponent(session) + "/cancel", {})
    ).json();
  }
  async read(op) {
    const res = await this.call(
      "session/" +
        encodeURIComponent(op.session) +
        "/stream?follow=false&startIndex=" +
        op.cursor,
    );
    if (res.headers.get("x-eve-stream-version") !== "27") {
      await res.body?.cancel();
      fail("stream_version");
    }
    let pending = "",
      size = 0;
    for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
      size += chunk.length;
      if (size > 4 * 1024 * 1024) fail("too_large");
      pending += chunk;
      const lines = pending.split("\n");
      pending = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const entry = JSON.parse(line);
        op.cursor++;
        for (const { type, data, scope } of entry.facts || []) {
          if (type === "turn.started" && data.cause?.deliveryId === op.delivery)
            op.turn = data.turnId;
          if (!op.turn || scope?.turnId !== op.turn) continue;
          if (
            type === "call.requested" &&
            !this.allowedTools().includes(data.capability?.name)
          )
            fail("unsupported_action");
          if (
            type === "content.completed" &&
            data.phase === "reply" &&
            data.kind === "text"
          )
            op.parts.set(data.partId, data.value);
          if (
            type === "call.requested" &&
            data.capability?.name === "draft_cohort"
          ) {
            if (!this.drafts || op.draftCall) fail("unsupported_action");
            op.draftCall = data.callId;
          }
          if (
            type === "call.settled" &&
            op.draftCall &&
            data.callId === op.draftCall &&
            data.outcome === "completed"
          ) {
            const draft = data.output;
            if (
              !draft?.expression ||
              draft.persisted !== false ||
              draft.revision !== op.baseRevision + 1 ||
              Buffer.byteLength(JSON.stringify(draft)) > 30000
            )
              fail("unsupported_action");
            op.draft = draft;
          }
          if (type === "turn.settled") {
            if (data.outcome !== "completed")
              return {
                status: data.outcome === "cancelled" ? "cancelled" : "failed",
              };
            const answer = (data.reply || [])
              .map((id) => op.parts.get(id))
              .filter(Boolean)
              .join("\n");
            if (!answer) fail("unsupported_action");
            if (Buffer.byteLength(answer) > 30000) fail("too_large");
            return { status: "completed", answer };
          }
        }
      }
    }
    if (pending.trim()) fail("invalid_stream");
  }
}

// One instance per authenticated principal, deployment and policy. Never share
// an instance between users. Only opaque application handles cross MCP.
export class Conversations {
  constructor({
    wait = 10000,
    timeout = 120000,
    ttl = 1800000,
    poll = 700,
    budget = { active: 0, limit: 8 },
    observe = () => {},
  } = {}) {
    Object.assign(this, { wait, timeout, ttl, poll, budget, observe });
    this.sessions = new Map();
    this.operations = new Map();
    this.requests = new Map();
  }
  sweep() {
    const expired = Date.now() - this.ttl;
    for (const [id, s] of this.sessions)
      if (!s.active && s.last < expired) this.sessions.delete(id);
    for (const [id, o] of this.operations)
      if (o.finished < expired || !this.sessions.has(o.conversationId))
        this.operations.delete(id);
    for (const [id, r] of this.requests)
      if (r.finished < expired) this.requests.delete(id);
  }
  reserve() {
    if (this.requests.size >= 2048) fail("capacity");
    if (this.operations.size < 128) return;
    const oldest = [...this.operations.values()]
      .filter((o) => o.finished !== undefined)
      .sort((a, b) => a.finished - b.finished)[0];
    if (!oldest) fail("capacity");
    this.operations.delete(oldest.operationId);
  }
  async invoke(backend, method, args) {
    this.sweep();
    if (args.sourceKey !== undefined && args.sourceKey !== backend.sourceKey)
      fail("denied");
    await backend.check();
    if (["pythia_result", "pythia_cancel"].includes(method)) {
      const op = this.operations.get(args.operationId);
      if (!op) fail("unknown_operation");
      if (method === "pythia_cancel" && op.status === "running") {
        op.stop = true;
        if (op.session) await backend.cancel(op.session);
      }
      return this.view(op);
    }
    if (method === "pythia_export_draft") {
      const s = this.sessions.get(args.conversationId);
      if (!backend.drafts || !s?.draft || s.closed)
        fail("unknown_conversation");
      if (s.active) fail("busy");
      if (args.revision !== s.draft.revision) fail("stale_revision");
      return structuredClone(s.draft);
    }
    if (method === "pythia_close") {
      const s = this.sessions.get(args.conversationId);
      if (!s) fail("unknown_conversation");
      if (s.active) fail("busy");
      this.sessions.delete(args.conversationId);
      this.sweep();
      return {
        schemaVersion: 1,
        conversationId: args.conversationId,
        status: "closed",
      };
    }
    const key = args.requestId;
    const signature = createHash("sha256")
      .update(
        JSON.stringify([
          method,
          args.conversationId,
          args.message,
          backend.sourceKey,
        ]),
      )
      .digest("hex");
    const previous = this.requests.get(key);
    if (previous) {
      if (previous.signature !== signature) fail("request_conflict");
      const op = this.operations.get(previous.operationId);
      if (!op) fail("result_expired");
      return this.view(op);
    }
    if (method === "pythia_ask" && this.sessions.size >= 128) fail("capacity");
    const conversationId =
      method === "pythia_ask" ? randomUUID() : args.conversationId;
    const s =
      method === "pythia_ask"
        ? { last: Date.now() }
        : this.sessions.get(conversationId);
    if (!s || s.closed) fail("unknown_conversation");
    if (s.active) fail("busy");
    if (this.budget.active >= this.budget.limit) fail("capacity");
    this.reserve();
    this.budget.active++;
    const operationId = randomUUID();
    const op = {
      conversationId,
      operationId,
      status: "running",
      baseRevision: s.draft?.revision ?? 0,
      cursor: 0,
      sourceKey: backend.sourceKey,
      parts: new Map(),
    };
    this.operations.set(operationId, op);
    const receipt = { signature, operationId };
    this.requests.set(key, receipt);
    this.sessions.set(conversationId, s);
    s.active = true;
    const task = this.run(backend, s, op, args.message, receipt);
    let timer;
    try {
      await Promise.race([
        task,
        new Promise((r) => {
          timer = setTimeout(r, this.wait);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    return this.view(op);
  }
  view({
    operationId,
    conversationId,
    status,
    answer,
    code,
    sourceKey,
    revision,
  }) {
    return {
      schemaVersion: 1,
      ...(sourceKey ? { sourceKey } : {}),
      ...(revision ? { revision } : {}),
      operationId,
      conversationId,
      status,
      ...(answer ? { answer } : {}),
      ...(code ? { code } : {}),
      ...(status === "running" ? { retryAfterMs: 2000 } : {}),
    };
  }
  async run(backend, s, op, message, receipt) {
    const started = Date.now();
    const deadline = started + this.timeout;
    try {
      Object.assign(op, await backend.start(s.id, message, s.draft));
      s.id = op.session;
      if (op.stop) await backend.cancel(s.id);
      while (Date.now() < deadline) {
        const result = await backend.read(op);
        if (result) {
          if (result.status === "completed" && op.draft) {
            s.draft = op.draft;
            op.revision = s.draft.revision;
          }
          Object.assign(op, result);
          return;
        }
        await new Promise((r) => setTimeout(r, this.poll));
      }
      fail("timeout");
    } catch (e) {
      s.closed = true;
      op.status = "failed";
      op.code = [
        "unsupported_action",
        "too_large",
        "timeout",
        "stream_version",
        "denied",
      ].includes(e.message)
        ? e.message
        : "indeterminate";
      if (op.session) await backend.cancel(op.session).catch(() => {});
    } finally {
      op.parts.clear();
      delete op.draft;
      s.last = op.finished = receipt.finished = Date.now();
      s.active = false;
      this.budget.active--;
      try {
        this.observe({
          status: op.status,
          code: op.code,
          durationMs: op.finished - started,
          active: this.budget.active,
        });
      } catch {
        // Metrics must not affect delivery.
      }
    }
  }
}
