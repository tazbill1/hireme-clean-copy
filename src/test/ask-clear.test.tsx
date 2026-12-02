import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { ask } = vi.hoisted(() => ({ ask: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({ Link: () => null, useLocation: () => ({ pathname: "/dashboard" }) }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/org", () => ({ useOrg: () => ({ orgId: "test-group" }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } } }));
vi.mock("@/lib/gm-assistant.functions", () => ({ askHiringAssistant: ask, applyAskActions: vi.fn() }));
vi.mock("@/lib/assistant-plans.functions", () => ({ manageAskPlan: vi.fn() }));
vi.mock("@/components/ask-nudges", () => ({ AskNudges: () => null, AskNudgeCount: () => null }));
vi.mock("@/lib/report-download", () => ({ downloadReport: vi.fn(), prepareReportPdf: vi.fn() }));

import { AskChat, AskClearChat, AskProvider } from "@/components/ask-chat";

afterEach(() => { cleanup(); vi.restoreAllMocks(); ask.mockReset(); });

function mount() {
  Element.prototype.scrollIntoView = vi.fn();
  render(<AskProvider><AskClearChat /><AskChat /></AskProvider>);
}
function send(question: string) {
  fireEvent.change(screen.getByRole("textbox", { name: "Your question" }), { target: { value: question } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}

describe("Clear Ask conversation", () => {
  it("keeps the conversation when confirmation is cancelled", async () => {
    ask.mockResolvedValue({ reply: "First answer", reports: [], actions: [] });
    vi.spyOn(window, "confirm").mockReturnValue(false);
    mount(); send("First question");
    await screen.findByText("First answer");
    fireEvent.click(screen.getByRole("button", { name: "Clear chat" }));
    expect(screen.getByText("First question")).toBeTruthy();
    expect(screen.getByText("First answer")).toBeTruthy();
  });

  it("clears history and drafts so a new question sends only fresh context", async () => {
    ask.mockResolvedValue({ reply: "Answer", reports: [], actions: [] });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    mount(); send("Old question");
    await screen.findByText("Answer");
    fireEvent.change(screen.getByRole("textbox", { name: "Your question" }), { target: { value: "Old draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear chat" }));
    expect(screen.queryByText("Old question")).toBeNull();
    expect((screen.getByRole("textbox", { name: "Your question" }) as HTMLTextAreaElement).value).toBe("");
    send("New question");
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    expect(ask.mock.calls[1]?.[0].data.messages).toEqual([{ role: "user", content: "New question" }]);
  });

  it("discards a pending old reply after clearing", async () => {
    let finish: ((value: unknown) => void) | undefined;
    ask.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    mount(); send("Pending question");
    fireEvent.click(screen.getByRole("button", { name: "Clear chat" }));
    await act(async () => { finish?.({ reply: "Late answer", reports: [], actions: [] }); });
    expect(screen.queryByText("Pending question")).toBeNull();
    expect(screen.queryByText("Late answer")).toBeNull();
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  });
});