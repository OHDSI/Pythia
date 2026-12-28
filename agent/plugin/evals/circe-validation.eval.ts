import { defineEval } from "eve/evals";

export default defineEval({
  description:
    "pythia validates a draft Circe cohort expression via validate_circe before proposing it",
  tags: ["workflow"],
  async test(t) {
    // Allow discovery and validation in separate turns of one session. A client proposal
    // ends the turn.
    const first = await t.send(
      "Draft a simple cohort: adults with a condition occurrence of essential hypertension " +
        "(SNOMED concept 320128) as the index event, no additional inclusion rules. " +
        "The concept id is given, so do not search for existing cohorts, library " +
        "phenotypes or concepts.",
    );
    await first.session.send(
      "Now compose that Circe cohort expression and check it compiles with validate_circe " +
        "before showing it to me. Do not propose anything to the editor and do not search.",
    );
    t.succeeded();
    t.calledTool("validate_circe");
    t.noFailedCalls();
  },
});
