import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { askSpokenReply, useAskSpeech } from "@/components/use-ask-speech";

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

it("reads only the proposal summary and preserves spoken confirmation guidance", () => {
  expect(askSpokenReply({ role: "assistant", content: "Long explanation", actions: [{ description: "Add a note for QA Avery" }] }))
    .toBe("Add a note for QA Avery Tap Confirm to go ahead.");
  expect(askSpokenReply({ role: "assistant", content: "Long explanation", plan: { request: "Add notes for QA applicants\nPrivate details", steps: [1, 2] } }))
    .toBe("Plan with 2 steps: Add notes for QA applicants Tap Confirm to go ahead.");
});

it("defaults off, remembers each user's choice, and does not replay history", () => {
  const speak = vi.fn(); const cancel = vi.fn();
  vi.stubGlobal("speechSynthesis", { speak, cancel });
  vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} });
  const old = { role: "assistant" as const, content: "Old answer" };
  const { result, rerender } = renderHook(({ user, messages }) => useAskSpeech(messages, user), { initialProps: { user: "user-a", messages: [old] } });
  expect(result.current.enabled).toBe(false);
  act(() => result.current.toggle());
  expect(localStorage.getItem("ask:speaker:user-a")).toBe("on");
  expect(speak).not.toHaveBeenCalled();
  rerender({ user: "user-a", messages: [old, { role: "assistant", content: "New reply" }] });
  expect(speak.mock.calls[0]?.[0].text).toBe("New reply");
  rerender({ user: "user-b", messages: [] });
  expect(result.current.enabled).toBe(false);
  rerender({ user: "user-a", messages: [] });
  expect(result.current.enabled).toBe(true);
});