import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

export default defineEval({
  description:
    "concept IDs quoted in the reply come from search_concepts results, not model recall",
  tags: ["grounding"],
  async test(t) {
    // Scenario term calibrated on a live Eunomia run: Eunomia's subset
    // vocabulary has NO hypertension concepts at all (search_concepts
    // returned 0 rows, leaving the agent nothing to ground its answer in),
    // but "Gastrointestinal hemorrhage" (a Standard Condition concept) IS
    // present — so the grounding invariant is actually satisfiable. The
    // assertion itself stays data-independent: it checks reply/tool-output
    // consistency, never a specific ID.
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

    // Asymmetric windows, deliberately: the allow-set regex (4-10 digits over
    // stringified outputs) over-collects (record counts, years) — it can only
    // ever make the subset check MORE permissive, never false-fail. The reply
    // side floors at 6 digits so prose years ("2020") don't count as concept
    // IDs; the cost is that a fabricated 4-5 digit ID slips past this check.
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
