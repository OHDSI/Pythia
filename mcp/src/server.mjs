import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
const id = z.string().uuid();
const turn = {
  message: z.string().trim().min(1).max(8192),
  requestId: z.string().min(1).max(128),
};
const output = z.strictObject({
  schemaVersion: z.literal(1),
  sourceKey: z.string().optional(),
  revision: z.number().optional(),
  operationId: id,
  conversationId: id,
  status: z.enum(["running", "completed", "cancelled", "failed"]),
  code: z.string().optional(),
  answer: z.string().optional(),
  retryAfterMs: z.number().optional(),
});
const definitions = {
  pythia_ask: [
    "Ask Pythia an OHDSI reference question. Use a new requestId per turn. Never send patient data.",
    turn,
  ],
  pythia_follow_up: [
    "Continue a Pythia conversation with a fresh requestId.",
    { ...turn, conversationId: id },
  ],
  pythia_result: [
    "Read a pending or completed answer without repeating the request.",
    { operationId: id },
  ],
  pythia_close: [
    "Release an idle local conversation and its cached answers. Does not delete upstream history.",
    { conversationId: id },
  ],
  pythia_cancel: [
    "Request cancellation. Poll until a terminal result.",
    { operationId: id },
  ],
};
export function server(backend, state) {
  const mcp = new McpServer(
    { name: "pythia", version: "0.1.0-beta.1" },
    { capabilities: { tools: {} } },
  );
  for (const [name, [description, shape]] of Object.entries(definitions)) {
    mcp.registerTool(
      name,
      {
        description,
        inputSchema: z.strictObject(
          name === "pythia_ask" && backend.sourceKey
            ? { ...shape, sourceKey: z.literal(backend.sourceKey).optional() }
            : shape,
        ),
        outputSchema:
          name === "pythia_close"
            ? z.strictObject({
                schemaVersion: z.literal(1),
                conversationId: id,
                status: z.literal("closed"),
              })
            : output,
      },
      async (input) => {
        try {
          if (input.message && Buffer.byteLength(input.message) > 8192)
            throw Error("too_large");
          const result = await state.invoke(backend, name, input);
          return {
            structuredContent: result,
            content: [{ type: "text", text: JSON.stringify(result) }],
            isError: result.status === "failed",
          };
        } catch (e) {
          const code = [
            "too_large",
            "unknown_operation",
            "unsupported_profile",
            "unknown_conversation",
            "busy",
            "capacity",
            "request_conflict",
            "result_expired",
            "denied",
          ].includes(e.message)
            ? e.message
            : "upstream";
          return { isError: true, content: [{ type: "text", text: code }] };
        }
      },
    );
  }
  if (backend.drafts)
    mcp.registerTool(
      "pythia_export_draft",
      {
        description:
          "Export a specific unsaved CIRCE draft revision for review.",
        inputSchema: z.strictObject({
          conversationId: id,
          revision: z.number().int().positive(),
        }),
        outputSchema: z.object({
          expression: z.record(z.string(), z.unknown()),
          revision: z.number(),
          persisted: z.literal(false),
          changes: z.array(z.string()),
          validation: z.string(),
        }),
      },
      async (input) => {
        try {
          const result = await state.invoke(
            backend,
            "pythia_export_draft",
            input,
          );
          return {
            structuredContent: result,
            content: [{ type: "text", text: JSON.stringify(result) }],
          };
        } catch (e) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text:
                  e.message === "stale_revision"
                    ? "stale_revision"
                    : "unavailable",
              },
            ],
          };
        }
      },
    );
  return mcp;
}
