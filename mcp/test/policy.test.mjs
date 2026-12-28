import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import policy from "../src/capabilities.json" with { type: "json" };
import { tools, vocabulary } from "../profile.mjs";

registerHooks({
  resolve(name, ctx, next) {
    return name === "eve/tools"
      ? {
          url: new URL("../../agent/test/eve_tools_stub.mjs", import.meta.url)
            .href,
          shortCircuit: true,
        }
      : next(name, ctx);
  },
});
const deployed = await import("../../agent/plugin/agent/tools/_build/tools.js");

test("every deployed capability has exactly one matching policy", () => {
  const names = [];
  for (const group of Object.values(policy)) {
    assert.ok(["browser", "server"].includes(group.execution));
    assert.ok(["none", "reference", "source"].includes(group.headless));
    for (const name of group.tools) {
      names.push(name);
      const tool = deployed.tools[name];
      assert.ok(tool, name);
      assert.equal(!!tool.clientOnly, group.execution === "browser", name);
      assert.equal(
        typeof tool.execute === "function",
        group.execution === "server",
        name,
      );
    }
  }
  assert.deepEqual(names.sort(), Object.keys(deployed.tools).sort());
  assert.equal(policy.proposals.requires, "approval");
  assert.equal(policy.patient.patientData, true);
  assert.deepEqual(policy.patient.tools.slice().sort(), [
    "get_cohort_samples",
    "get_person_profile",
  ]);
});

test("only reviewed read-only tools are exported to headless profiles", () => {
  assert.deepEqual(tools.slice().sort(), [
    "get_reference_phenotype",
    "phenotype_patterns",
    "search_ohdsi_book",
    "search_phenotypes",
  ]);
  assert.deepEqual(vocabulary.slice().sort(), [
    "search_concepts",
    "validate_circe",
  ]);
});
