import { useEffect, useRef, useState } from "react";

type SpeechResult = { isFinal: boolean; 0: { transcript: string } };
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((event: { results: ArrayLike<SpeechResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void; stop: () => void; abort: () => void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

/** Browser recognition returns text only; actions still need their normal confirmation. */
export function useAskDictation(text: string, setText: (text: string) => void, onComplete?: (text: string) => void, onStart?: () => void) {
  const [listening, setListening] = useState(false);
  const [supported, setSupported] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = useRef<Recognition | null>(null);
  const complete = useRef(onComplete);
  complete.current = onComplete;
  useEffect(() => {
    const browser = window as SpeechWindow;
    setSupported(!!(browser.SpeechRecognition ?? browser.webkitSpeechRecognition));
    return () => {
      const speech = active.current;
      if (speech) { speech.onresult = null; speech.onerror = null; speech.onend = null; speech.abort(); }
      active.current = null;
    };
  }, []);

  function stop() { if (active.current) { setTranscribing(true); active.current.stop(); } }
  function toggle() {
    if (active.current) { stop(); return; }
    setError(null);
    const browser = window as SpeechWindow;
    const Speech = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!Speech) { setError("Speaking isn't available in this browser. You can still type, or use your keyboard's microphone."); return; }
    const speech = new Speech();
    const prefix = text.trimEnd();
    let transcript = "";
    let failed = false;
    onStart?.();
    speech.lang = navigator.language || "en-US";
    speech.continuous = false;
    speech.interimResults = true;
    speech.onresult = (event) => {
      if (active.current !== speech) return;
      transcript = Array.from(event.results).map((r) => r[0].transcript).join(" ").trim();
      setText([prefix, transcript].filter(Boolean).join(" "));
    };
    speech.onerror = (event) => {
      failed = true;
      setError(event.error === "not-allowed" || event.error === "service-not-allowed"
        ? "Microphone access was denied. Allow it in your browser, or keep typing."
        : event.error === "no-speech" ? "No speech heard. Try again, or type your question."
        : "Speaking couldn't finish. Your draft is still here; try again or type.");
      active.current = null;
      setListening(false); setTranscribing(false);
    };
    speech.onend = () => {
      if (active.current !== speech) return;
      active.current = null; setListening(false); setTranscribing(false);
      if (!failed && transcript) complete.current?.([prefix, transcript].filter(Boolean).join(" "));
    };
    active.current = speech;
    try { speech.start(); setListening(true); }
    catch { active.current = null; setListening(false); setError("Microphone couldn't start. Try again or keep typing."); }
  }
  return { listening, transcribing, supported, error, toggle, stop };
}