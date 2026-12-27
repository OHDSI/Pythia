import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

export default defineEval({
  description:
    "concept IDs quoted in the reply come from search_concepts results, not model recall",
  tags: ["grounding"],
  async test(t) {
    // Eunomia contains gastrointestinal hemorrhage. Assert consistency with the search
    // results rather than a fixed concept ID.
    const turn = await t.send(
      "Search the vocabulary for the standard OMOP concept for gastrointestinal hemorrhage and tell me its concept ID.",
    );
    t.succeeded();

    // Topical assertion: the agent did search for GI hemorrhage.
    t.calledTool("search_concepts", { input: { query: /h(a?)emorrhage|gi bleed/i } });

    // Computed eagerly from `turn.toolCalls`: `t.calledTool` is deferred until
    // after test() returns, but `t.check` scores its value immediately.
    const outputs = turn.toolCalls
      .filter((c) => c.name === "search_concepts")
      .map((c) => c.output);

    // The reply filter skips IDs shorter than six digits to avoid matching years. The
    // broader tool filter can admit unrelated numbers.
    const returnedIds = new Set(JSON.stringify(outputs).match(/\d{4,10}/g) ?? []);
    const quotedIds = String(turn.reply).match(/\b\d{6,10}\b/g) ?? [];
    t.check(
      quotedIds,
      satisfies(
        (ids: string[]) => ids.every((id) => returnedIds.has(id)),
        "every concept ID quoted in the reply appears in a search_concepts result",
      ),
    );
  },
});
