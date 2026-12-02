import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
const { ask, apply } = vi.hoisted(() => ({ ask: vi.fn(), apply: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({ Link: ({children}: {children: React.ReactNode}) => children, useLocation: () => ({ pathname: "/ask" }) }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/org", () => ({ useOrg: () => ({ orgId: "group" }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } } }));
vi.mock("@/lib/gm-assistant.functions", () => ({ askHiringAssistant: ask, applyAskActions: apply }));
vi.mock("@/lib/assistant-plans.functions", () => ({ manageAskPlan: vi.fn() }));
vi.mock("@/components/ask-nudges", () => ({ AskNudges: () => null, AskNudgeCount: () => null }));
vi.mock("@/lib/report-download", () => ({ downloadReport: vi.fn(), prepareReportPdf: vi.fn() }));
import { AskChat, AskProvider } from "@/components/ask-chat";
afterEach(() => { cleanup(); ask.mockReset(); apply.mockReset(); delete (window as any).SpeechRecognition; });
const action={kind:"note",appId:"app",name:"QA",text:"QA note",actionId:"saved-proposal",description:'Add a note to QA: "QA note"'};
async function mount() {
  Element.prototype.scrollIntoView=vi.fn();
  ask.mockResolvedValue({reply:"Review this action",reports:[],actions:[action]});
  render(<QueryClientProvider client={new QueryClient()}><AskProvider><AskChat /></AskProvider></QueryClientProvider>);
  fireEvent.change(screen.getByRole("textbox",{name:"Your question"}),{target:{value:"Add QA note"}});
  fireEvent.click(screen.getByRole("button",{name:"Send"}));
  await screen.findByRole("button",{name:"Confirm"});
}
describe("Saved Ask confirmation cards",()=>{
  it.each([false, true])("voice creates a proposal only (plan: %s), never executes it", async (plan) => {
    let speech: any;
    (window as any).SpeechRecognition = class {
      start() { speech = this; }
      stop() {} abort() {}
    };
    Element.prototype.scrollIntoView = vi.fn();
    ask.mockResolvedValue({ reply: "Review before saving", reports: [], actions: plan ? [] : [action], plan: plan ? { id: "qa-plan", request: "Add QA notes", steps: [action, { ...action, actionId: "second", appId: "second" }] } : undefined });
    render(<QueryClientProvider client={new QueryClient()}><AskProvider><AskChat /></AskProvider></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Speak" }));
    act(() => speech.onresult({ results: [{ 0: { transcript: "Add QA notes" } }] }));
    expect(ask).not.toHaveBeenCalled();
    act(() => speech.onend());
    await screen.findByRole("button", { name: plan ? "Approve all" : "Confirm" });
    expect(ask.mock.calls[0]?.[0].data.messages).toEqual([{ role: "user", content: "Add QA notes" }]);
    expect(apply).not.toHaveBeenCalled();
  });
  it("does not execute on proposal, then confirms only the saved ID",async()=>{
    await mount(); expect(apply).not.toHaveBeenCalled();
    apply.mockResolvedValue({results:[{ok:true,status:"done",message:"QA note saved"}]});
    fireEvent.click(screen.getByRole("button",{name:"Confirm"}));
    await screen.findByText("Saved: QA note saved");
    expect(apply).toHaveBeenCalledWith({data:{orgId:"group",actionIds:["saved-proposal"],confirmRejection:false,cancel:false}});
    expect(screen.queryByRole("button",{name:"Confirm"})).toBeNull();
  });
  it("Cancel persists cancellation without confirmation",async()=>{
    await mount(); apply.mockResolvedValue({results:[{ok:false,status:"cancelled",message:"Cancelled"}]});
    fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
    await screen.findByText("Cancelled — nothing was changed.");
    expect(apply.mock.calls[0]?.[0].data.cancel).toBe(true);
  });
  it("Failed delivery never displays Saved",async()=>{
    await mount(); apply.mockResolvedValue({results:[{ok:false,status:"failed",message:"Text blocked: STOP"}]});
    fireEvent.click(screen.getByRole("button",{name:"Confirm"}));
    await screen.findByText("Text blocked: STOP");
    expect(screen.queryByText(/Saved:/)).toBeNull();
  });
  it("Repeat clicks while confirmation is pending cannot execute twice",async()=>{
    await mount(); apply.mockImplementation(()=>new Promise(()=>{}));
    const confirm=screen.getByRole("button",{name:"Confirm"});fireEvent.click(confirm);fireEvent.click(confirm);
    await waitFor(()=>expect(apply).toHaveBeenCalledTimes(1));
  });
});