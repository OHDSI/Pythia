import { defineEval } from "eve/evals";

export default defineEval({
  description:
    "pythia emits an add_inclusion_rule proposal (a clientOnly tool: no server-side execute, " +
    "the host forwards the call to the frontend for approval) when asked to add an inclusion rule",
  tags: ["workflow", "hitl"],
  async test(t) {
    // Eunomia includes ibuprofen but lacks metformin.
    await t.send(
      "Add an inclusion rule requiring at least one prior ibuprofen exposure before the index date.",
    );
    t.succeeded();
    // clientOnly tools never receive a result from the server — the turn ends
    // right after the tool-call request and the frontend resolves it, so eve
    // settles the call "interrupted" when the turn ends, not "completed".
    t.calledTool("add_inclusion_rule", { status: "interrupted", count: 1 });
  },
});
