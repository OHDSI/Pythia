import { defineEval } from "eve/evals";

export default defineEval({
  description:
    "dropping part of a cohort uses remove_inclusion_rule rather than rebuilding the " +
    "definition or telling the user to edit it by hand",
  tags: ["workflow", "hitl"],
  async test(t) {
    await t.send(
      "The cohort has an inclusion rule called 'Exclude prior GI bleed'. Drop that rule.",
    );
    t.succeeded();
    // clientOnly proposal, resolved by the frontend: it gets no server result,
    // so eve settles the call "interrupted" when the turn ends.
    t.calledTool("remove_inclusion_rule", { status: "interrupted" });
  },
});
