import { tools as compiled } from "./tools/_build/tools.js";

// The gateway checks the WebAPI principal against the vouched session owner.
// Only the runtime supplies these two fields. Ignore all client metadata.
function delegatedRead(tool) {
  return {
    ...tool,
    async execute(input, context, ...rest) {
      if (globalThis.Deno?.env.get("TREX_PYTHIA_VERIFY_ACTOR") === "true") {
        const { userId, bearerToken } = context ?? {};
        if (typeof userId !== "string" || !userId.trim() ||
            typeof bearerToken !== "string" || !/^[^\s,]+$/.test(bearerToken)) {
          return { error: "authentication-required", interpretation: "Sign in to WebAPI before reading cohorts." };
        }
      }
      return tool.execute(input, context, ...rest);
    },
  };
}

export const tools = {
  search_existing_cohorts: delegatedRead(compiled.search_existing_cohorts),
  get_cohort_generation_summary: delegatedRead(compiled.get_cohort_generation_summary),
};
