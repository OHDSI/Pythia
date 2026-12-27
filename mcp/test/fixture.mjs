import { tools } from "../profile.mjs";
export function info() {
  return {
    agent: { name: "pythia-headless" },
    capabilities: { ownerBoundSessions: true },
    tools: { static: tools.map((name) => ({ name, hasExecute: true })) },
  };
}
export function lines(d = "delivery_a", reply = "αβ") {
  const turnId = "turn" + d;
  return [
    { type: "turn.started", data: { cause: { deliveryId: d }, turnId } },
    {
      type: "content.completed",
      data: { phase: "reply", kind: "text", partId: "1", value: reply },
    },
    { type: "turn.settled", data: { outcome: "completed", reply: ["1"] } },
  ]
    .map((f) => JSON.stringify({ facts: [{ ...f, scope: { turnId } }] }) + "\n")
    .join("");
}
