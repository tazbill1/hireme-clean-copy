import { generateResponse, type ResponsesInputItem, type OpenAIAstraResponsesFields } from "@lovable.dev/ai-gateway";
import { asSchema, type FlexibleSchema } from "ai";

export function askGatewayTool<I>(definition: { description: string; inputSchema: FlexibleSchema<I>; execute: (input: I) => unknown }) {
  return { description: definition.description, inputSchema: definition.inputSchema, execute: async (raw: unknown) => {
    const schema = asSchema(definition.inputSchema);
    if (!schema.validate) throw new Error("Tool validation unavailable");
    const parsed = await schema.validate(raw);
    if (!parsed.success) return { error: "Missing or invalid details. Ask the user to clarify." };
    return definition.execute(parsed.value);
  } };
}

/** Only read/propose tools are supplied here; confirmation is never an AI tool. */
export async function runAskGateway(system: string, messages: { role: "user" | "assistant"; content: string }[], tools: Record<string, { description: string; inputSchema: FlexibleSchema<unknown>; execute: (input: unknown) => Promise<unknown> }>) {
  const entries = Object.keys(tools);
  const input: ResponsesInputItem[] = messages.map((m) => m.role === "assistant"
    ? { role: "assistant", content: [{ type: "output_text", text: m.content }] }
    : { role: "user", content: m.content });
  const definitions: NonNullable<OpenAIAstraResponsesFields["tools"]> = [];
  for (const name of entries) {
    const tool = tools[name];
    if (!tool) continue;
    const parameters = await asSchema(tool.inputSchema).jsonSchema;
    definitions.push({ type: "function", name, description: typeof tool.description === "string" ? tool.description : "", parameters: { ...parameters }, strict: false });
  }
  for (let step = 0; step < 8; step++) {
    const response = await generateResponse({ model: "openai/gpt-6-astra", instructions: system, input, tools: definitions,
      reasoning: { effort: "low", summary: "auto" }, include: ["reasoning.encrypted_content"] });
    const calls = response.output.filter((item) => item.type === "function_call");
    if (!calls.length) return response.output.flatMap((item) => item.type === "message"
      ? item.content.flatMap((part) => part.type === "output_text" ? [part.text] : []) : []).join("\n");
    for (const item of response.output) {
      if (item.type === "function_call") input.push({ type: "function_call", call_id: item.call_id, name: item.name, arguments: item.arguments });
      else if (item.type === "reasoning") input.push(item);
    }
    for (const call of calls) {
      const key = entries.find((name) => name === call.name);
      const tool = key ? tools[key] : undefined;
      let output: unknown = { error: "Unknown tool" };
      if (tool?.execute) {
        output = await tool.execute(JSON.parse(call.arguments));
      }
      input.push({ type: "function_call_output", call_id: call.call_id, output: JSON.stringify(output) });
    }
  }
  return "Please narrow this request so I can finish it.";
}