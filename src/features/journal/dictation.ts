// ============================================================================
// Dictation — Hebrew speech-to-text in the browser (Chrome / Edge).
// ----------------------------------------------------------------------------
// Uses the browser's built-in recognizer (the Web Speech API — in Chrome it's
// Google's own speech service, the same family as Gboard on a Pixel). Free, no
// keys, good Hebrew.
//
//   • continuous + interim results: the words appear while you speak (grey),
//     and every pause "finalizes" a chunk — one sentence, more or less.
//   • Chrome stops a session after a silence / ~1 minute → we restart it
//     automatically until the user presses stop, so a whole notebook page can
//     be read in one go.
//   • Spoken punctuation: "נקודה" "פסיק" "סימן שאלה" "סימן קריאה"
//     "נקודתיים" "שורה חדשה" "פסקה חדשה".
// ============================================================================
import { useCallback, useEffect, useRef, useState } from 'react';

type RecognitionResult = { isFinal: boolean; 0: { transcript: string; confidence: number } };
type RecognitionEvent = { resultIndex: number; results: ArrayLike<RecognitionResult> };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const dictationSupported = recognitionCtor() !== null;

/** Unambiguous phrases → converted wherever they're said. */
const BREAKS: [string, string][] = [
  ['פסקה חדשה', '\n\n'],
  ['שורה חדשה', '\n'],
];
/** Punctuation words are also ordinary words ("זו נקודה חשובה"), so they're
 *  converted only as the LAST word of a chunk — i.e. said, then a pause. */
const MARKS: [string, string][] = [
  ['סימן שאלה', '?'],
  ['סימן קריאה', '!'],
  ['נקודתיים', ':'],
  ['נקודה', '.'],
  ['פסיק', ','],
];

/** Spoken punctuation → marks. (JS \b doesn't treat Hebrew letters as word
 *  characters, so words are matched on spaces / edges.) */
export function applySpokenPunctuation(text: string): string {
  let t = ` ${text.trim()} `;
  for (const [w, mark] of BREAKS) t = t.replace(new RegExp(`\\s+${w}(?=\\s)`, 'g'), mark);
  for (const [w, mark] of MARKS) t = t.replace(new RegExp(`\\s+${w}\\s*$`), mark);
  return t
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^ +| +$/g, '');
}

export type DictationError = 'not-allowed' | 'no-speech' | 'network' | 'unsupported' | 'other';

export function useDictation(onFinal: (text: string, confidence: number) => void) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<DictationError | null>(null);
  const recRef = useRef<Recognition | null>(null);
  const wantRef = useRef(false);
  const onFinalRef = useRef(onFinal);
  onFinalRef.current = onFinal;

  const startSession = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor) {
      setError('unsupported');
      return;
    }
    const rec = new Ctor();
    rec.lang = 'he-IL';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      let live = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const alt = r[0];
        if (r.isFinal) {
          const text = applySpokenPunctuation(alt.transcript);
          if (text) onFinalRef.current(text, alt.confidence);
        } else {
          live += alt.transcript;
        }
      }
      setInterim(live);
    };
    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return; // just silence
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        wantRef.current = false;
        setError('not-allowed');
      } else if (e.error === 'network') setError('network');
      else setError('other');
    };
    rec.onend = () => {
      setInterim('');
      if (wantRef.current) {
        // Chrome ends sessions on its own — keep listening until "stop".
        try {
          rec.start();
          return;
        } catch {
          /* fall through */
        }
      }
      setListening(false);
      recRef.current = null;
    };
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
      setError(null);
    } catch {
      setError('other');
    }
  }, []);

  const start = useCallback(() => {
    wantRef.current = true;
    if (!recRef.current) startSession();
  }, [startSession]);

  const stop = useCallback(() => {
    wantRef.current = false;
    recRef.current?.stop();
  }, []);

  useEffect(
    () => () => {
      wantRef.current = false;
      recRef.current?.abort();
    },
    [],
  );

  return { listening, interim, error, start, stop, supported: dictationSupported };
}
