import { defineEval } from "eve/evals";

export default defineEval({
  description:
    "two-stage pattern: draft_concept_set_spec commits clinical terms BEFORE search_concepts resolves any IDs",
  tags: ["workflow"],
  async test(t) {
    // Request just the concept set so the headless harness never needs interactive plan
    // approval.
    await t.send(
      "Draft one brand-new standalone concept set for type 2 diabetes — just the concept set, " +
        "no cohort and no plan. Commit the clinical terms in a draft spec first, then resolve " +
        "the concept IDs against the vocabulary.",
    );
    t.succeeded();
    t.calledTool("draft_concept_set_spec", {
      input: { clinical_terms: (v: unknown) => Array.isArray(v) && v.length > 0 },
    });
    t.calledTool("search_concepts");
    t.toolOrder(["draft_concept_set_spec", "search_concepts"]);
  },
});
