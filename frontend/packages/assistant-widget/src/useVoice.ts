import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

/** Voice input (microphone) and read-aloud (speaker) for the assistant, built on the browser's own Web Speech API. No library, no
 * recording kept by the widget: the transcript becomes ordinary question text and the reply is read with the browser's voice.
 * Both features are simply absent in a browser that does not offer them. */

interface RecognitionAlternativeLike {
  transcript: string;
}
interface RecognitionResultLike {
  isFinal: boolean;
  [index: number]: RecognitionAlternativeLike;
}
interface RecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<RecognitionResultLike>;
}
interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: RecognitionEventLike) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type RecognitionCtor = new () => RecognitionLike;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function synthesis(): SpeechSynthesis | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") return null;
  return window.speechSynthesis;
}

// Support is read on the client only (the server render reports "no"), so markup never differs between server and browser.
const subscribeNone = () => () => undefined;
const micSupportedNow = () => recognitionCtor() !== null;
const speakSupportedNow = () => synthesis() !== null;
const no = () => false;

export type MicProblem = "denied" | "failed" | null;

export interface VoiceOptions {
  locale: string;
  /** The words still being heard (not final yet), so the question box can show them. */
  onInterim: (text: string) => void;
  /** The finished sentence, once the speaker stops. */
  onTranscript: (text: string) => void;
}

export function useVoice({ locale, onInterim, onTranscript }: VoiceOptions) {
  const micSupported = useSyncExternalStore(subscribeNone, micSupportedNow, no);
  const speakSupported = useSyncExternalStore(subscribeNone, speakSupportedNow, no);
  const [listening, setListening] = useState(false);
  const [micProblem, setMicProblem] = useState<MicProblem>(null);
  const [speakingKey, setSpeakingKey] = useState<string | null>(null);

  const handlers = useRef({ onInterim, onTranscript });
  useEffect(() => {
    handlers.current = { onInterim, onTranscript };
  });
  const recRef = useRef<RecognitionLike | null>(null);
  const speakingRef = useRef<string | null>(null);

  const stopSpeaking = useCallback(() => {
    speakingRef.current = null;
    setSpeakingKey(null);
    synthesis()?.cancel();
  }, []);

  /** Reads `text` aloud and marks `key` as the one being read. Starting another reply replaces the current one. */
  const speak = useCallback(
    (key: string, text: string) => {
      const synth = synthesis();
      if (!synth || !text.trim()) return;
      synth.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = locale;
      const done = () => {
        if (speakingRef.current === key) {
          speakingRef.current = null;
          setSpeakingKey(null);
        }
      };
      u.onend = done;
      u.onerror = done;
      speakingRef.current = key;
      setSpeakingKey(key);
      synth.speak(u);
    },
    [locale],
  );

  /** Stops listening. `discard` drops what was heard (the panel is closing or a question is being sent another way). */
  const stopListening = useCallback((discard = false) => {
    const rec = recRef.current;
    if (!rec) return;
    if (discard) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      recRef.current = null;
      setListening(false);
      rec.abort();
    } else {
      rec.stop(); // `onend` then delivers the finished sentence
    }
  }, []);

  const startListening = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor || recRef.current) return;
    synthesis()?.cancel(); // never listen to our own voice
    speakingRef.current = null;
    setSpeakingKey(null);
    setMicProblem(null);
    const rec = new Ctor();
    rec.lang = locale;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    let finalText = "";
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i += 1) {
        const r = e.results[i];
        if (!r || !r[0]) continue;
        if (r.isFinal) finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
      handlers.current.onInterim((finalText + interim).trim());
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") setMicProblem("denied");
      else if (e.error !== "no-speech" && e.error !== "aborted") setMicProblem("failed");
    };
    rec.onend = () => {
      recRef.current = null;
      setListening(false);
      const text = finalText.trim();
      if (text) handlers.current.onTranscript(text);
      else handlers.current.onInterim("");
    };
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      recRef.current = null;
      setMicProblem("failed");
    }
  }, [locale]);

  // leaving the page (or unmounting the widget) must not leave the microphone open or a voice talking
  useEffect(
    () => () => {
      const rec = recRef.current;
      if (rec) {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.abort();
        recRef.current = null;
      }
      synthesis()?.cancel();
    },
    [],
  );

  return { micSupported, speakSupported, listening, micProblem, speakingKey, startListening, stopListening, speak, stopSpeaking };
}
