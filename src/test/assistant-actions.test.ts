import { describe, expect, it, vi } from "vitest";
import { askActionsSchema } from "@/lib/ask-actions";
import { askGatewayTool, runAskGateway } from "@/lib/ask-gateway.server";
import { z } from "zod";

const { generate } = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock("@lovable.dev/ai-gateway", () => ({ generateResponse: generate }));
const appId = "11111111-1111-4111-8111-111111111111";
const base = { appId, name: "QA Applicant" };

describe("confirmed Ask action rules", () => {
  it("accepts each requested action with concrete values", () => {
    const result = askActionsSchema.parse([
      { ...base, kind: "note", text: "Available Monday" },
      { ...base, kind: "stage", to: "interview" },
      { ...base, kind: "text", text: "Are you available Monday?" },
      { ...base, kind: "interview", startsAt: "2026-11-16T16:00:00Z", timeZone: "America/Chicago" },
      { ...base, kind: "rating", rating: 4 },
    ]);
    expect(result.map((a) => a.kind)).toEqual(["note", "stage", "text", "interview", "rating"]);
  });
  it("limits staff texts to the existing 600-character limit", () => {
    expect(askActionsSchema.safeParse([{ ...base, kind: "text", text: "a".repeat(600) }]).success).toBe(true);
    expect(askActionsSchema.safeParse([{ ...base, kind: "text", text: "a".repeat(601) }]).success).toBe(false);
  });
  it("requires profile stars from 1 through 5", () => {
    expect(askActionsSchema.safeParse([{ ...base, kind: "rating", rating: 0 }]).success).toBe(false);
    expect(askActionsSchema.safeParse([{ ...base, kind: "rating", rating: 6 }]).success).toBe(false);
    expect(askActionsSchema.safeParse([{ ...base, kind: "rating", rating: 5 }]).success).toBe(true);
  });
  it("rejects retired and invented stages", () => {
    expect(askActionsSchema.safeParse([{ ...base, kind: "stage", to: "other_location" }]).success).toBe(false);
    expect(askActionsSchema.safeParse([{ ...base, kind: "stage", to: "promoted" }]).success).toBe(false);
  });
  it("validates tool inputs before calling application logic", async () => {
    const execute = vi.fn();
    const tool = askGatewayTool({ description: "propose", inputSchema: z.object({ rating: z.number().min(1).max(5) }), execute });
    await tool.execute({ rating: 6 });
    expect(execute).not.toHaveBeenCalled();
    await tool.execute({ rating: 4 });
    expect(execute).toHaveBeenCalledWith({ rating: 4 });
  });
  it("executes only proposal tools, carrying their outputs into the reply", async () => {
    generate.mockReset();
    generate.mockResolvedValueOnce({ output: [{ type: "function_call", name: "propose", call_id: "c1", arguments: '{"rating":4}' }] });
    generate.mockResolvedValueOnce({ output: [{ type: "message", content: [{ type: "output_text", text: "Review and confirm." }] }] });
    const execute = vi.fn().mockResolvedValue({ proposed: true });
    const tools = { propose: askGatewayTool({ description: "propose", inputSchema: z.object({ rating: z.number() }), execute }) };
    expect(await runAskGateway("system", [{ role: "user", content: "Rate QA 4" }], tools)).toBe("Review and confirm.");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(generate.mock.calls[1]?.[0].input).toContainEqual({ type: "function_call_output", call_id: "c1", output: '{"proposed":true}' });
    expect(generate.mock.calls[0]?.[0].tools.map((t: { name: string }) => t.name)).toEqual(["propose"]);
  });
});