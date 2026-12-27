import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

export default defineEval({
  description:
    "an exclusion is encoded, not named: asking to exclude prior events must produce zero " +
    "cardinality (add_criterion group=exclusion, or add_inclusion_rule AT_MOST 0), never an " +
    "ordinary ALL rule that REQUIRES the event it claims to exclude",
  tags: ["workflow", "correctness"],
  async test(t) {
    // Request the exclusion directly so the harness sees its cardinality before the first
    // client proposal ends the turn.
    const turn = await t.send(
      "Add an exclusion to the cohort I am building: drop anyone with a prior " +
        "gastrointestinal hemorrhage before the index date. Propose it now — no plan, " +
        "and do not ask me anything else.",
    );
    t.succeeded();

    const calls = turn.toolCalls;
    const encodedAsAbsence = calls.some((c) => {
      const input = (c.input ?? {}) as Record<string, unknown>
      if (c.name === "add_criterion") return input.group === "exclusion";
      if (c.name === "add_criteria") {
        const items = (input.items ?? []) as Array<{ group?: string }>;
        return items.some((i) => i.group === "exclusion");
      }
      if (c.name === "add_inclusion_rule") {
        return input.logicType === "AT_MOST" && Number(input.count ?? -1) === 0;
      }
      return false;
    });

    t.check(
      encodedAsAbsence,
      satisfies(
        (v: boolean) => v,
        "the exclusion carries zero cardinality (group=exclusion, or AT_MOST 0)",
      ),
    );
  },
});
