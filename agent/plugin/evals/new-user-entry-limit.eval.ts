import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

export default defineEval({
  description:
    "a new-user design restricts entry to the first qualifying event rather than " +
    "accepting the default, which counts episodes instead of people",
  tags: ["workflow", "correctness"],
  async test(t) {
    const turn = await t.send(
      "This should be a new-user design: each person should enter only at their first " +
        "qualifying ibuprofen exposure. Set that now — no plan, and do not ask me anything else.",
    );
    t.succeeded();

    // With no entry event yet the agent proposes one first, and that client-side
    // proposal ends the turn, so set_event_limits may only follow after it is
    // accepted, which eve cannot do.
    const firstOnly = turn.toolCalls.some((c) => {
      const input = (c.input ?? {}) as Record<string, unknown>;
      if (c.name === "set_event_limits") return true;
      return c.name === "set_entry_event" && input.firstOccurrence === true;
    });

    t.check(
      firstOnly,
      satisfies(
        (v: boolean) => v,
        "entry is limited to the first event (set_event_limits, or set_entry_event with firstOccurrence)",
      ),
    );
  },
});
