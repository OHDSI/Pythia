// Used by the Trex worker. The adapter commits only a completed turn's result.
export function draftTool(engine, manifest) {
  if (engine.draftVersion !== 1) throw Error("Unsupported draft engine");
  const names = [
    "set_entry_event",
    "set_observation_window",
    "add_inclusion_rule",
  ];
  const variants = names.map((name) => ({
    type: "object",
    additionalProperties: false,
    required: ["name", "args"],
    properties: {
      name: { type: "string", enum: [name] },
      args: manifest.find((m) => m.name === name).schema,
    },
  }));
  return {
    description:
      "Build a temporary CIRCE draft. Submit all requested changes in a single ordered batch once per turn. Return the draft revision for export. Never saves or generates a cohort.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["operations"],
      properties: {
        operations: {
          type: "array",
          minItems: 1,
          maxItems: 12,
          items: { oneOf: variants },
        },
      },
    },
    execute: ({ operations }, ctx) => {
      if (
        !ctx.userId ||
        !ctx.sessionId ||
        !Array.isArray(operations) ||
        !operations.length ||
        operations.length > 12
      )
        throw Error("Invalid draft context");
      const previous = ctx.metadata?.draft;
      let expression = previous?.expression ?? engine.emptyDraft();
      for (const { name, args } of operations) {
        if (!names.includes(name)) throw Error("Unsupported edit");
        expression = engine.editDraft(expression, name, args);
      }
      const draft = {
        revision: (previous?.revision ?? 0) + 1,
        expression,
        changes: operations.map((o) => o.name),
        persisted: false,
        validation: "ATLAS schema only",
      };
      if (JSON.stringify(draft).length > 7000) throw Error("Draft too large");
      return draft;
    },
  };
}
