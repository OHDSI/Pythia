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
