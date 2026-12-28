import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";

export default defineEval({
  description:
    "pythia searches OMOP standard concepts for a diabetes cohort via search_concepts and surfaces standard concepts in its reply",
  tags: ["workflow"],
  async test(t) {
    const turn = await t.send(
      "I'm building a cohort of type 2 diabetes patients. Search for the standard OMOP concepts for type 2 diabetes.",
    );
    t.succeeded();
    t.calledTool("search_concepts", { input: { query: /diabet/i } });
    t.noFailedCalls();
    // Accept equivalent descriptions of standard vocabulary concepts.
    t.check(turn.reply, includes(/standard\s+concept|standard\s+vocabular|SNOMED/i));
  },
});
