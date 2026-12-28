import { defineEval } from "eve/evals";

export default defineEval({
  description:
    "a cohort described as adults encodes the age restriction (add_demographic_criterion) " +
    "instead of leaving it in the name only",
  tags: ["workflow", "correctness"],
  async test(t) {
    // An adult cohort must encode the age restriction in its definition.
    await t.send(
      "Restrict the cohort I'm building to adults, 18 and over. Propose it now — " +
        "no plan, and do not ask me anything else.",
    );
    t.succeeded();
    // A client-side tool gets no server result, so eve settles the call
    // "interrupted" when the turn ends.
    t.calledTool("add_demographic_criterion", { status: "interrupted" });
  },
});
