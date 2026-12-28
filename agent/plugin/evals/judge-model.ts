import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { Experimental_DecisionLanguageModel } from "@ai-sdk/provider-utils/experimental-decision";

// Eve interprets strings as Gateway IDs. Wrap the Bedrock model for structured decisions.
// Bearer authentication bypasses SigV4 using placeholder credentials.
export function bedrockJudgeModel(modelId: string): Experimental_DecisionLanguageModel {
  return new Experimental_DecisionLanguageModel({ model: bedrockLanguageModel(modelId), provider: "amazon-bedrock" });
}

function bedrockLanguageModel(modelId: string) {
  const region = process.env.AWS_REGION || "us-east-1";
  const bearerToken = process.env.AWS_BEARER_TOKEN_BEDROCK || "";
  if (!bearerToken) {
    return createAmazonBedrock({ region })(modelId);
  }
  const origFetch = globalThis.fetch;
  return createAmazonBedrock({
    region,
    accessKeyId: "bearer-token-auth",
    secretAccessKey: "bearer-token-auth",
    fetch: (url: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      headers.set("Authorization", `Bearer ${bearerToken}`);
      return origFetch(url, { ...init, headers });
    },
  })(modelId);
}
