/**
 * Browser-only lip-sync approximation for window.speechSynthesis.
 *
 * The Web Speech API does not expose audio samples or phoneme timing, so the
 * mouth shapes are estimated from the text itself:
 *   1. The utterance text is turned into a timeline of visemes (Oculus/ARKit
 *      names such as viseme_aa, viseme_PP) using simple English
 *      letter-to-mouth-shape rules, timed from the speaking rate.
 *   2. Whenever the browser fires SpeechSynthesisUtterance "boundary" events,
 *      the timeline is re-anchored to the word that is actually being spoken,
 *      which removes drift. Voices that never fire boundary events (some
 *      network voices) simply run on the estimate.
 *   3. If speech is still going after the estimate runs out, a gentle generic
 *      mouth movement keeps going until the utterance ends.
 */

export type Viseme =
  | "viseme_aa" | "viseme_E" | "viseme_I" | "viseme_O" | "viseme_U"
  | "viseme_PP" | "viseme_FF" | "viseme_TH" | "viseme_DD" | "viseme_kk"
  | "viseme_CH" | "viseme_SS" | "viseme_nn" | "viseme_RR";

export const VISEMES: Viseme[] = [
  "viseme_aa", "viseme_E", "viseme_I", "viseme_O", "viseme_U",
  "viseme_PP", "viseme_FF", "viseme_TH", "viseme_DD", "viseme_kk",
  "viseme_CH", "viseme_SS", "viseme_nn", "viseme_RR",
];

export interface LipSyncFrame {
  /** Target weight (0..1) for each active viseme. Missing keys mean 0. */
  visemes: Partial<Record<Viseme, number>>;
  /** Rough loudness/openness 0..1, useful for simple 2D mouths or meters. */
  level: number;
  /** True while an utterance is being spoken. */
  speaking: boolean;
}

interface Segment {
  start: number; // seconds from utterance start
  end: number;
  viseme: Viseme | null; // null = closed/rest
  weight: number;
  wordStart: number; // char index of the word this segment belongs to (-1 for pauses)
}

const DIGRAPHS: Array<[string, Viseme]> = [
  ["th", "viseme_TH"], ["sh", "viseme_CH"], ["ch", "viseme_CH"], ["ph", "viseme_FF"],
  ["ng", "viseme_nn"], ["ck", "viseme_kk"], ["qu", "viseme_kk"], ["wh", "viseme_U"],
  ["oo", "viseme_U"], ["ee", "viseme_I"], ["ea", "viseme_I"], ["ou", "viseme_O"],
  ["ow", "viseme_O"], ["ai", "viseme_E"], ["ay", "viseme_E"], ["oi", "viseme_O"],
];

const SINGLE: Record<string, Viseme> = {
  a: "viseme_aa", e: "viseme_E", i: "viseme_I", o: "viseme_O", u: "viseme_U", y: "viseme_I",
  p: "viseme_PP", b: "viseme_PP", m: "viseme_PP",
  f: "viseme_FF", v: "viseme_FF",
  t: "viseme_DD", d: "viseme_DD",
  k: "viseme_kk", g: "viseme_kk", c: "viseme_kk", q: "viseme_kk", x: "viseme_kk", h: "viseme_kk",
  j: "viseme_CH",
  s: "viseme_SS", z: "viseme_SS",
  n: "viseme_nn", l: "viseme_nn",
  r: "viseme_RR", w: "viseme_U",
};

const VOWELS = new Set<Viseme>(["viseme_aa", "viseme_E", "viseme_I", "viseme_O", "viseme_U"]);

/** Average characters per second of typical browser voices at rate 1. */
const BASE_CHARS_PER_SECOND = 14;

function buildTimeline(text: string, rate: number): Segment[] {
  const unit = 1 / (BASE_CHARS_PER_SECOND * Math.max(0.3, rate || 1));
  const segs: Segment[] = [];
  let t = 0;
  const lower = text.toLowerCase();
  let i = 0;
  let wordStart = -1;

  const push = (viseme: Viseme | null, units: number, weight: number, ws: number) => {
    const dur = units * unit;
    const last = segs[segs.length - 1];
    // Merge repeated shapes (e.g. "ll", "ss") so the mouth doesn't flutter.
    if (last && last.viseme === viseme && last.wordStart === ws) {
      last.end += dur;
    } else {
      segs.push({ start: t, end: t + dur, viseme, weight, wordStart: ws });
    }
    t += dur;
  };

  while (i < lower.length) {
    const ch = lower[i];
    if (/[a-z0-9']/.test(ch)) {
      if (wordStart < 0) wordStart = i;
      if (/[0-9]/.test(ch)) { // digits are spoken as words: approximate with a vowel/consonant pair
        push("viseme_E", 1.6, 0.75, wordStart);
        push("viseme_nn", 1.2, 0.6, wordStart);
        i += 1;
        continue;
      }
      if (ch === "'") { i += 1; continue; }
      const pair = lower.slice(i, i + 2);
      const di = DIGRAPHS.find(([g]) => g === pair);
      if (di) {
        const v = di[1];
        push(v, VOWELS.has(v) ? 2.2 : 1.6, VOWELS.has(v) ? 0.85 : 0.7, wordStart);
        i += 2;
        continue;
      }
      const v = SINGLE[ch];
      if (v) {
        // A trailing silent "e" barely moves the mouth.
        const silentE = ch === "e" && (i + 1 >= lower.length || !/[a-z]/.test(lower[i + 1])) && i > wordStart;
        if (!silentE) push(v, VOWELS.has(v) ? 1.5 : 1, VOWELS.has(v) ? 0.9 : 0.7, wordStart);
        else push(null, 0.4, 0, wordStart);
      }
      i += 1;
      continue;
    }
    // Not a letter: end of word.
    wordStart = -1;
    if (/[.!?]/.test(ch)) push(null, 6, 0, -1);
    else if (/[,;:—–-]/.test(ch)) push(null, 3.5, 0, -1);
    else if (/\s/.test(ch)) push(null, 0.7, 0, -1);
    i += 1;
  }
  return segs;
}

export class SpeechLipSync {
  private segs: Segment[] = [];
  private t0 = 0; // performance.now() at timeline position 0
  private token = 0;
  private activeToken = 0;
  private cursor = 0;

  /** Call from SpeechSynthesisUtterance.onstart. Returns a token for stop(). */
  start(text: string, rate = 1): number {
    this.token += 1;
    this.activeToken = this.token;
    this.segs = buildTimeline(text, rate);
    this.t0 = performance.now();
    this.cursor = 0;
    return this.token;
  }

  /** Call from SpeechSynthesisUtterance.onboundary with event.charIndex. */
  boundary(charIndex: number, token?: number): void {
    if (!this.activeToken || (token !== undefined && token !== this.activeToken)) return;
    const seg = this.segs.find((s) => s.wordStart >= charIndex && s.wordStart >= 0);
    if (!seg) return;
    // Re-anchor so that this word starts now.
    this.t0 = performance.now() - seg.start * 1000;
    this.cursor = Math.max(0, this.segs.indexOf(seg) - 1);
  }

  /** Call from onend/onerror. Ignores stale tokens from cancelled utterances. */
  stop(token?: number): void {
    if (token !== undefined && token !== this.activeToken) return;
    this.activeToken = 0;
    this.segs = [];
  }

  get speaking(): boolean {
    return this.activeToken !== 0;
  }

  frame(now: number = performance.now()): LipSyncFrame {
    if (!this.activeToken) return { visemes: {}, level: 0, speaking: false };
    const t = (now - this.t0) / 1000;
    const segs = this.segs;
    const last = segs[segs.length - 1];

    if (!last || t > last.end) {
      // Speech still running past our estimate: soft generic movement.
      const p = (Math.sin(t * 9.1) + Math.sin(t * 5.3 + 1.2)) * 0.25 + 0.5;
      const shapes: Viseme[] = ["viseme_aa", "viseme_E", "viseme_O", "viseme_nn"];
      const v = shapes[Math.floor(t * 6) % shapes.length];
      return { visemes: { [v]: 0.35 + p * 0.35 }, level: 0.3 + p * 0.4, speaking: true };
    }
    if (t < 0) return { visemes: {}, level: 0, speaking: true };

    if (this.cursor >= segs.length || segs[this.cursor].start > t) this.cursor = 0;
    while (this.cursor < segs.length - 1 && segs[this.cursor].end <= t) this.cursor += 1;
    const seg = segs[this.cursor];
    if (!seg.viseme) return { visemes: {}, level: 0.05, speaking: true };

    // Ease in/out within the segment so shapes blend instead of snapping.
    const dur = Math.max(0.001, seg.end - seg.start);
    const k = (t - seg.start) / dur;
    const env = Math.min(1, Math.sin(Math.PI * Math.min(1, Math.max(0, k))) * 1.6 + 0.35);
    const w = seg.weight * env;
    const level = VOWELS.has(seg.viseme) ? w : seg.viseme === "viseme_PP" ? 0.1 : w * 0.55;
    return { visemes: { [seg.viseme]: w }, level, speaking: true };
  }
}

/** Shared driver: the interview page feeds it, the avatar reads from it. */
export const speechLipSync = new SpeechLipSync();
