import { defineEvalConfig } from "eve/evals";
import { bedrockJudgeModel } from "./judge-model.ts";

// Use the Bedrock decision adapter. If the region lacks the US inference profile, use
// anthropic.claude-sonnet-4-6.
export default defineEvalConfig({
  judge: { model: bedrockJudgeModel("us.anthropic.claude-sonnet-4-6") },
  maxConcurrency: 4,
  timeoutMs: 180_000,
});
