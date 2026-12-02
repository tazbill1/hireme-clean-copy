import { useEffect, useRef, useState } from "react";

type SpokenReply = {
  role: "user" | "assistant";
  content: string;
  actions?: { description?: string | undefined }[] | undefined;
  plan?: { request: string; steps: unknown[] } | undefined;
};

export function askSpokenReply(message: SpokenReply): string {
  if (message.plan || message.actions?.length) {
    const summary = (message.plan
      ? `Plan with ${message.plan.steps.length} steps: ${message.plan.request}`
      : message.actions?.[0]?.description || message.content).split(/\r?\n/)[0]?.trim() || "Review the proposed action.";
    return `${summary} Tap Confirm to go ahead.`;
  }
  return message.content.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
}

/** A browser-local user preference, never audio storage or an execution path. */
export function useAskSpeech(messages: SpokenReply[], userId: string | null) {
  const [supported, setSupported] = useState(false);
  const [preference, setPreference] = useState<{ userId: string | null; enabled: boolean }>({ userId: null, enabled: false });
  const [error, setError] = useState<string | null>(null);
  const count = useRef(messages.length);
  const enabled = preference.userId === userId && preference.enabled && !!userId;
  const stop = () => { window.speechSynthesis?.cancel(); };
  useEffect(() => {
    setSupported(!!window.speechSynthesis && !!window.SpeechSynthesisUtterance);
    let saved = false;
    try { saved = !!userId && localStorage.getItem(`ask:speaker:${userId}`) === "on"; } catch { /* Typing/speech still work without storage. */ }
    setPreference({ userId, enabled: saved });
    return () => { window.speechSynthesis?.cancel(); };
  }, [userId]);
  useEffect(() => {
    const added = messages.length > count.current;
    count.current = messages.length;
    const reply = messages.at(-1);
    if (!added || !enabled || !supported || reply?.role !== "assistant") return;
    const text = askSpokenReply(reply);
    if (!text) return;
    stop();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = navigator.language || "en-US";
    utterance.onerror = (event) => {
      if (event.error !== "canceled" && event.error !== "interrupted") setError("Spoken replies aren't available right now. You can still read Penny's reply.");
    };
    window.speechSynthesis.speak(utterance);
  }, [messages, enabled, supported]);
  function toggle() {
    if (!userId) return;
    stop(); setError(null);
    setPreference({ userId, enabled: !enabled });
    try { localStorage.setItem(`ask:speaker:${userId}`, enabled ? "off" : "on"); } catch { /* Session-only preference if storage is unavailable. */ }
  }
  return { enabled, supported, toggle, stop, error };
}