// Run after benchmark/prepare.py with the built ATLAS bundle.
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import assert from "node:assert/strict";
const { editDraft } = await import(pathToFileURL(process.env.ATLAS_DRAFT));
const dir = new URL("../../benchmark/cache/", import.meta.url);
const files = fs.readdirSync(dir).filter((f) => /^\d+\.json$/.test(f));
assert.ok(files.length);
for (const f of files) {
  const current = JSON.parse(fs.readFileSync(new URL(f, dir)));
  const expected = structuredClone(current);
  const next = editDraft(current, "set_observation_window", {
    priorDays: 365,
    postDays: 0,
  });
  assert.deepEqual(current, expected, f);
  expected.PrimaryCriteria.ObservationWindow = { PriorDays: 365, PostDays: 0 };
  assert.deepEqual(next, expected, f);
}
console.log("Observation window and immutability verified:", files.length);
