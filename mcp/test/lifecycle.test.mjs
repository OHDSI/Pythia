import assert from "node:assert/strict";
import test from "node:test";
import { Conversations } from "../src/adapter.mjs";

test("long conversations evict answers without redispatching retries", async () => {
  let starts = 0;
  const backend = {
    check: async () => {},
    start: async () => ({ session: String(++starts) }),
    read: async () => ({ status: "completed", answer: "ok" }),
  };
  const state = new Conversations();
  const ask = { requestId: "first", message: "hello" };
  const { conversationId } = await state.invoke(backend, "pythia_ask", ask);
  let last;
  for (let i = 1; i < 300; i++)
    last = await state.invoke(backend, "pythia_follow_up", {
      conversationId,
      requestId: String(i),
      message: "more",
    });
  assert.equal(state.operations.size, 128);
  await assert.rejects(
    state.invoke(backend, "pythia_ask", ask),
    /result_expired/,
  );
  assert.equal(starts, 300);
  assert.equal(
    (await state.invoke(backend, "pythia_result", last)).answer,
    "ok",
  );
  assert.equal(
    (await state.invoke(backend, "pythia_close", { conversationId })).status,
    "closed",
  );
  assert.equal(state.operations.size, 0);
  assert.equal(state.sessions.size, 0);
  await assert.rejects(
    state.invoke(backend, "pythia_ask", ask),
    /result_expired/,
  );
  state.sweep();
  assert.equal(starts, 300);
});

test("cannot close or evict a running turn", async () => {
  const state = new Conversations({ wait: 1 });
  let complete;
  const backend = {
    check: async () => {},
    start: async () => ({ session: "a" }),
    read: () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  };
  const turn = await state.invoke(backend, "pythia_ask", {
    requestId: "a",
    message: "hello",
  });
  await assert.rejects(state.invoke(backend, "pythia_close", turn), /busy/);
  complete({ status: "completed", answer: "ok" });
  await new Promise((resolve) => setImmediate(resolve));
  state.operations.get(turn.operationId).finished = 0;
  state.requests.get("a").finished = 0;
  state.sweep();
  assert.equal(state.operations.size, 0);
  assert.equal(state.requests.size, 0);
  assert.equal(state.sessions.size, 1);
});

test("shared budget covers background work and reports only operational fields", async () => {
  const budget = { active: 0, limit: 1 };
  const events = [];
  const a = new Conversations({
    budget,
    wait: 1,
    observe: (e) => events.push(e),
  });
  const b = new Conversations({ budget });
  let complete;
  const backend = {
    check: async () => {},
    start: async () => ({ session: "private" }),
    read: () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  };
  const input = { requestId: "private", message: "private" };
  const turn = await a.invoke(backend, "pythia_ask", input);
  assert.equal(turn.status, "running");
  await assert.rejects(b.invoke(backend, "pythia_ask", input), /capacity/);
  complete({ status: "completed", answer: "private" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(budget.active, 0);
  assert.equal(events.length, 1);
  assert.deepEqual(Object.keys(events[0]).sort(), [
    "active",
    "code",
    "durationMs",
    "status",
  ]);
  assert.ok(!JSON.stringify(events).includes("private"));
  const next = await b.invoke(
    {
      ...backend,
      read: async () => {
        throw Error("upstream");
      },
      cancel: async () => {},
    },
    "pythia_ask",
    input,
  );
  assert.equal(next.status, "failed");
  assert.equal(budget.active, 0);
});
