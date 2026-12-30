// Speech recognition built into the browser (Chrome, Edge, Safari; not Firefox).

const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
export const canListen = Boolean(Recognition) && window.isSecureContext;

const PROBLEMS: Record<string, string> = {
  'not-allowed': 'The microphone is blocked. Allow it in the browser, or type instead.',
  'service-not-allowed': 'Speech recognition is turned off on this device. Type instead.',
  'no-speech': 'Didn’t hear anything. Try again, or type instead.',
  network: 'Speech recognition is offline. Type instead.',
};

/** Listens for one phrase. Returns a function that stops early. */
export function listen(onText: (text: string) => void, onEnd: (problem: string) => void): () => void {
  const r = new Recognition();
  let problem = '';
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    onEnd(problem);
  };
  // Some browsers offer speech recognition but never answer.
  const timer = setTimeout(() => { problem = PROBLEMS['no-speech']; end(); r.abort(); }, 10_000);
  r.lang = 'en-US'; // Titles and artists are mostly English.
  r.interimResults = true;
  r.onresult = (e: any) => {
    if (!ended) onText(Array.from(e.results as any[], (x) => x[0].transcript).join(' ').trim());
  };
  r.onerror = (e: any) => {
    if (e.error !== 'aborted') problem = PROBLEMS[e.error] ?? 'That didn’t work. Type instead.';
  };
  r.onend = end;
  try { r.start(); } catch { problem = 'That didn’t work. Type instead.'; end(); }
  return () => { end(); r.abort(); };
}
