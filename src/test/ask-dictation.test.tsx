import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAskDictation } from "@/components/use-ask-dictation";

afterEach(() => { delete (window as any).SpeechRecognition; });
describe("Ask speaking", () => {
  it("puts dictated words into an editable draft and stops listening", () => {
    let speech: any;
    class MockSpeech { start = vi.fn(); stop = vi.fn(); abort = vi.fn(); constructor() { speech = this; } }
    (window as any).SpeechRecognition = MockSpeech;
    const setText = vi.fn();
    const { result, unmount } = renderHook(() => useAskDictation("Next interview", setText));
    act(() => result.current.toggle());
    expect(result.current.listening).toBe(true);
    act(() => speech.onresult({ results: [{ 0: { transcript: "tomorrow" } }] }));
    expect(setText).toHaveBeenCalledWith("Next interview tomorrow");
    act(() => result.current.toggle());
    expect(speech.stop).toHaveBeenCalledOnce();
    act(() => speech.onend());
    expect(result.current.listening).toBe(false);
    unmount();
  });
  it("keeps typing available when the browser cannot dictate", () => {
    const { result } = renderHook(() => useAskDictation("", vi.fn()));
    act(() => result.current.toggle());
    expect(result.current.listening).toBe(false);
    expect(result.current.error).toBeTruthy();
  });
  it("releases the microphone on unmount", () => {
    let speech: any;
    class MockSpeech { start = vi.fn(); stop = vi.fn(); abort = vi.fn(); constructor() { speech = this; } }
    (window as any).SpeechRecognition = MockSpeech;
    const { result, unmount } = renderHook(() => useAskDictation("", vi.fn()));
    act(() => result.current.toggle());
    unmount();
    expect(speech.abort).toHaveBeenCalledOnce();
    expect(speech.onresult).toBeNull();
  });
  it.each([false, true])("sends recognized text once after recognition ends (manual stop: %s)", (manual) => {
    let speech: any;
    class MockSpeech { start = vi.fn(); stop = vi.fn(); abort = vi.fn(); constructor() { speech = this; } }
    (window as any).SpeechRecognition = MockSpeech;
    const complete = vi.fn();
    const { result } = renderHook(() => useAskDictation("", vi.fn(), complete));
    act(() => result.current.toggle());
    act(() => speech.onresult({ results: [{ 0: { transcript: "Add a QA note" } }] }));
    expect(complete).not.toHaveBeenCalled();
    if (manual) act(() => result.current.stop());
    act(() => { speech.onend(); speech.onend(); });
    expect(complete).toHaveBeenCalledExactlyOnceWith("Add a QA note");
  });
  it("never sends denied or empty voice input", () => {
    let speech: any;
    class MockSpeech { start = vi.fn(); stop = vi.fn(); abort = vi.fn(); constructor() { speech = this; } }
    (window as any).SpeechRecognition = MockSpeech;
    const complete = vi.fn();
    const { result } = renderHook(() => useAskDictation("Typed draft", vi.fn(), complete));
    act(() => result.current.toggle());
    act(() => speech.onend());
    expect(complete).not.toHaveBeenCalled();
    act(() => result.current.toggle());
    act(() => speech.onerror({ error: "not-allowed" }));
    act(() => speech.onend());
    expect(complete).not.toHaveBeenCalled();
  });
});