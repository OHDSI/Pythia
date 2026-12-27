#!/usr/bin/env -S deno run --allow-read --allow-write
// Generate instructions.md from the compiled prompt. Use the Deno import map for
// eve/tools.
import { instructions, reviewerInstructions } from "../out/tools.js";

if (typeof instructions !== "string" || instructions.length < 1000) {
  console.error(
    `gen-instructions: expected a substantial instructions string from out/tools.js, got ${
      typeof instructions
    } of length ${instructions?.length ?? "n/a"}`,
  );
  Deno.exit(1);
}

const outPath = new URL("../plugin/agent/instructions.md", import.meta.url);
await Deno.mkdir(new URL(".", outPath), { recursive: true });
await Deno.writeTextFile(outPath, instructions);

console.log(`gen-instructions: wrote ${outPath.pathname} (${instructions.length} chars)`);

// The reviewer subagent's system prompt (pythia.reviewer/prompt). Its
// agent.edn is committed by hand next to it.
if (typeof reviewerInstructions !== "string" || reviewerInstructions.length < 500) {
  console.error("gen-instructions: expected reviewer instructions from out/tools.js");
  Deno.exit(1);
}
const reviewerPath = new URL("../plugin/agent/subagents/reviewer/instructions.md", import.meta.url);
await Deno.mkdir(new URL(".", reviewerPath), { recursive: true });
await Deno.writeTextFile(reviewerPath, reviewerInstructions);

console.log(`gen-instructions: wrote ${reviewerPath.pathname} (${reviewerInstructions.length} chars)`);
