import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { build } from "../profile.mjs";
test("headless installation is separate and restricted", (t) => {
  const root = mkdtempSync(tmpdir() + "/profile-");
  t.after(() => rmSync(root, { recursive: true }));
  const dir = root + "/plugin";
  build(dir);
  assert.throws(() => build(dir));
  assert.deepEqual(readdirSync(dir + "/agent").sort(), [
    "agent.ts",
    "instructions.md",
    "resources",
    "tools",
  ]);
  assert.deepEqual(readdirSync(dir + "/agent/tools").sort(), [
    "_build",
    "get_reference_phenotype.js",
    "phenotype_patterns.js",
    "search_ohdsi_book.js",
    "search_phenotypes.js",
  ]);
  assert.equal(
    JSON.parse(readFileSync(dir + "/package.json")).trex.agents[0].env
      .PYTHIA_BLOCK_PATIENT_DATA,
    "true",
  );
});
