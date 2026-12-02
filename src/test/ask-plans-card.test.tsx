import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
const { manage } = vi.hoisted(() => ({ manage: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/org", () => ({ useOrg: () => ({ orgId: "qa" }) }));
vi.mock("@/lib/assistant-plans.functions", () => ({ manageAskPlan: manage }));
import { AskPlanCard } from "@/components/ask-plan-card";
const steps = [1, 2, 3].map((n) => ({ kind: "note" as const, appId: `app-${n}`, name: `QA ${n}`, text: "note", actionId: `step-${n}`, description: `Add note QA ${n}` }));
const waiting = steps.map((s) => ({ id: s.actionId, status: "proposed", message: "Waiting" }));
afterEach(() => { cleanup(); manage.mockReset(); });
async function mount() {
  manage.mockResolvedValueOnce({ status: "proposed", steps: waiting });
  render(<QueryClientProvider client={new QueryClient()}><AskPlanCard plan={{ id: "plan", request: "QA", steps }} /></QueryClientProvider>);
  await waitFor(() => expect(screen.getByRole("button", { name: "Approve all" })).not.toBeDisabled());
}
describe("Selectable confirmed Ask plans", () => {
  it("never executes before approval; unchecking excludes that step", async () => {
    await mount(); expect(manage).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("checkbox", { name: "Include Add note QA 2" }));
    const outcomes = waiting.map((s) => s.id === "step-2" ? { ...s, status: "cancelled" } : s);
    manage.mockResolvedValueOnce({ status: "approved", steps: outcomes });
    manage.mockResolvedValueOnce({ status: "running", steps: outcomes.map((s) => s.id === "step-1" ? { ...s, status: "failed", message: "Permission changed" } : s) });
    manage.mockResolvedValueOnce({ status: "partly done", steps: outcomes.map((s) => ({ ...s, status: s.id === "step-1" ? "failed" : s.id === "step-3" ? "done" : "cancelled", message: s.id === "step-1" ? "Permission changed" : "saved" })) });
    fireEvent.click(screen.getByRole("button", { name: "Approve all (2)" }));
    await screen.findByText("2 of 2 done · 1 worked · 1 failed");
    expect(manage.mock.calls[1]?.[0].data.selectedIds).toEqual(["step-1", "step-3"]);
    expect(manage.mock.calls.slice(2).map((c) => c[0].data.actionId)).toEqual(["step-1", "step-3"]);
  });
  it("Cancel runs no steps", async () => {
    await mount(); manage.mockResolvedValueOnce({ status: "cancelled", steps: waiting.map((s) => ({ ...s, status: "cancelled" })) });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await screen.findByText("Cancelled — nothing was changed.");
    expect(manage.mock.calls.map((c) => c[0].data.operation)).toEqual(["read", "cancel"]);
  });
});