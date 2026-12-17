import { v2 } from "@/api/v2/request";

import { paintRange, showWord, type HighlightView } from "./pageHighlight";
import { firstOnPage, ssmlToSpoken, wordIndexAt, wordRanges } from "./readAloud";

/** The view's read-aloud parts this voice uses (vendor/foliate-js/tts.js). */
export type ServerVoiceView = HighlightView & {
  tts?: {
    start(): string | undefined;
    from(range: Range): string | undefined;
    next(): string | undefined;
    setMark(mark: string): Range | undefined;
  } | null;
  initTTS?: (
    granularity?: string,
    nodeFilter?: undefined,
    highlighter?: (range: Range) => void,
  ) => Promise<void>;
  lastLocation?: { range?: Range } | null;
  renderer?: HighlightView["renderer"] & { nextSection?: () => Promise<void> };
};

type State = "off" | "playing" | "paused";

/** A sentence to say: its text, where it is on the page, and its audio once asked for. */
type Line = { text: string; range: Range | null; clip?: Promise<Clip> };
/** A sentence's audio, and when each word starts, by its place in the text. */
type Clip = { url: string; words: { at: number; start: number }[] };

/** A sentence's audio kept on this device (offline/voicePack.ts). */
type KeptClip = { voice: string; audio: Blob; words: readonly { text: string; start: number }[] };

/** Sentences asked for ahead of the one heard, so the next is ready when it ends. */
const AHEAD = 3;
/** Sentences behind the one heard whose audio is kept, for skipping back. */
const KEEP_BEHIND = 8;

/**
 * A short silent WAV, played inside the tap that starts reading: iOS lets a page play sound only after a tap, and then lets the same element go on playing.
 * A blob URL, made once: the page's media-src allows blob: but not data:.
 */
let silentWavURL: string | undefined;
function silentWav(): string {
  if (silentWavURL) return silentWavURL;
  const samples = 800;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) =>
    [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, samples, true);
  bytes.fill(128, 44);
  silentWavURL = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
  return silentWavURL;
}

/**
 * Where each said word starts in the sentence's text. The voice may say a
 * word differently from how it is written (numbers, say), so one not found
 * keeps the place of the one before.
 */
export function placeWords(
  text: string,
  words: readonly { text: string; start: number }[],
): { at: number; start: number }[] {
  const lower = text.toLowerCase();
  const placed: { at: number; start: number }[] = [];
  let cursor = 0;
  for (const word of words) {
    if (!/[\p{L}\p{N}]/u.test(word.text)) continue; // punctuation said as a pause
    const found = lower.indexOf(word.text.toLowerCase(), cursor);
    if (found < 0) continue;
    placed.push({ at: found, start: word.start });
    cursor = found + word.text.length;
  }
  return placed;
}

/**
 * Reads the book aloud with Silo's voice: each sentence is said by the
 * server (POST /api/v2/ebooks/{id}/voice) and played as audio, so it goes on
 * with the screen locked and in Silent mode, unlike the device's voices.
 * Sentences are asked for a few ahead, one at a time; the word being said is
 * highlighted from the times the voice tells.
 */
export class ServerVoiceEngine {
  #run = 0;
  #audio: HTMLAudioElement | null = null;
  #view: ServerVoiceView | null = null;
  #lines: Line[] = [];
  #index = 0;
  /** Whether the chapter's last block is in #lines. */
  #chapterLoaded = false;
  /** Requests go one after another: the voice server says one sentence at a time fastest. */
  #queue: Promise<unknown> = Promise.resolve();
  #frame: number | null = null;
  #restart = false;

  constructor(
    private readonly getView: () => ServerVoiceView | null,
    private readonly opts: {
      book: () => { contentId: string; fileId: number } | null;
      voice: () => string;
      /** The sentence's audio kept on this device with the book, if it is. */
      kept?: (text: string) => Promise<KeptClip | undefined>;
      rate: () => number;
      onState: (state: State) => void;
      onLang: (lang: string) => void;
      /** The voice did not answer: the device's voices take over at the sentence it failed in. */
      onFail: (at: Range | null) => void;
    },
  ) {}

  #element(): HTMLAudioElement {
    this.#audio ??= new Audio();
    return this.#audio;
  }

  /** Adds a block's sentences, with their places on the page taken now: foliate forgets them at its next block. */
  #addBlock(ssml: string | undefined) {
    const block = ssmlToSpoken(ssml);
    if (block.lang) this.opts.onLang(block.lang);
    const tts = this.#view?.tts;
    for (const part of block.parts) {
      const range = part.mark ? (tts?.setMark(part.mark)?.cloneRange() ?? null) : null;
      this.#lines.push({ text: part.text, range });
    }
    return block.parts;
  }

  /** Keeps sentences loaded and asked for ahead of the one heard. */
  #fill() {
    const tts = this.#view?.tts;
    while (!this.#chapterLoaded && tts && this.#lines.length - this.#index <= AHEAD) {
      const ssml = tts.next();
      if (ssml === undefined) this.#chapterLoaded = true;
      else this.#addBlock(ssml);
    }
    for (let i = this.#index; i <= this.#index + AHEAD && i < this.#lines.length; i++) {
      void this.#clip(this.#lines[i]!).catch(() => {});
    }
  }

  #clip(line: Line): Promise<Clip> {
    if (line.clip) return line.clip;
    const book = this.opts.book();
    const voice = this.opts.voice();
    const clip = this.#queue.then(async () => {
      // Audio kept with the book plays when it is in the voice chosen, or
      // when the server cannot be reached.
      const kept = await this.opts.kept?.(line.text).catch(() => undefined);
      const fromKept = (k: KeptClip) => ({
        url: URL.createObjectURL(k.audio),
        words: placeWords(line.text, k.words),
      });
      if (kept && (kept.voice === voice || !navigator.onLine)) return fromKept(kept);
      if (!book) throw new Error("no book");
      try {
        const said = await v2("POST /api/v2/ebooks/{content_id}/voice", {
          path: { content_id: book.contentId },
          body: { file_id: book.fileId, voice, text: line.text },
        });
        const bytes = Uint8Array.from(atob(said.audio), (c) => c.charCodeAt(0));
        return {
          url: URL.createObjectURL(new Blob([bytes], { type: said.content_type })),
          words: placeWords(line.text, said.words),
        };
      } catch (error) {
        if (kept) return fromKept(kept);
        throw error;
      }
    });
    line.clip = clip;
    this.#queue = clip.catch(() => {});
    // A failed sentence is asked for again next time.
    clip.catch(() => {
      if (line.clip === clip) line.clip = undefined;
    });
    return clip;
  }

  /** Says sentence `index`, then the ones after it. */
  async #say(index: number, from = 0) {
    const run = ++this.#run;
    this.#stopWords();
    this.#index = index;
    this.#fill();
    // Audio of sentences well behind is let go; going back asks for it again.
    const old = this.#lines[index - KEEP_BEHIND];
    if (old?.clip) {
      void old.clip.then((clip) => URL.revokeObjectURL(clip.url)).catch(() => {});
      old.clip = undefined;
    }
    const line = this.#lines[index];
    if (!line) return this.#nextChapter(run);
    if (line.range) void this.#view?.renderer?.scrollToAnchor?.(line.range);
    let clip: Clip;
    try {
      clip = await this.#clip(line);
    } catch {
      if (run !== this.#run) return;
      this.stop();
      return this.opts.onFail(line.range);
    }
    if (run !== this.#run) return;
    const audio = this.#element();
    if (audio.src !== clip.url) audio.src = clip.url;
    audio.playbackRate = this.opts.rate();
    audio.currentTime = from;
    audio.onended = () => {
      if (run === this.#run) void this.#say(index + 1);
    };
    try {
      await audio.play();
    } catch {
      if (run !== this.#run) return;
      this.stop();
      return this.opts.onFail(line.range);
    }
    if (run !== this.#run) return;
    this.#followWords(run, line, clip);
  }

  /** Highlights each word as it is said; the sentence when the voice tells no words. */
  #followWords(run: number, line: Line, clip: Clip) {
    if (!line.range) return;
    if (clip.words.length === 0) return paintRange(this.#view, line.range);
    const ranges = wordRanges(line.range);
    let shown = -1;
    const tick = () => {
      if (run !== this.#run) return;
      const time = this.#audio?.currentTime ?? 0;
      let at = -1;
      for (const word of clip.words) {
        if (word.start > time) break;
        at = word.at;
      }
      const index = at < 0 ? -1 : wordIndexAt(line.text, at);
      if (index !== shown && ranges[index]) {
        shown = index;
        showWord(this.#view, ranges[index]);
      }
      this.#frame = requestAnimationFrame(tick);
    };
    tick();
  }

  #stopWords() {
    if (this.#frame !== null) cancelAnimationFrame(this.#frame);
    this.#frame = null;
  }

  async #nextChapter(run: number) {
    const view = this.#view;
    const tts = view?.tts;
    if (!view || !tts) return this.stop();
    try {
      await view.renderer?.nextSection?.();
      if (run !== this.#run) return;
      await view.initTTS?.("sentence", undefined, () => {});
    } catch {
      return this.stop();
    }
    if (run !== this.#run) return;
    if (!view.tts || view.tts === tts) return this.stop(); // the end of the book
    this.#reset();
    this.#addBlock(view.tts.start());
    void this.#say(0);
  }

  #reset() {
    for (const line of this.#lines) {
      void line.clip?.then((clip) => URL.revokeObjectURL(clip.url)).catch(() => {});
    }
    this.#lines = [];
    this.#index = 0;
    this.#chapterLoaded = false;
  }

  /** Starts reading at the top of the page shown. */
  async start() {
    const view = this.getView();
    if (!view?.initTTS) return;
    this.#view = view;
    const run = ++this.#run;
    const audio = this.#element();
    audio.src = silentWav();
    void audio.play().catch(() => {});
    this.opts.onState("playing");
    try {
      await view.initTTS("sentence", undefined, () => {});
    } catch {
      return this.stop();
    }
    if (run !== this.#run || !view.tts) return;
    this.#reset();
    const range = view.lastLocation?.range;
    let ssml: string | undefined;
    try {
      ssml = range ? view.tts.from(range) : view.tts.start();
    } catch {
      ssml = view.tts.start();
    }
    const parts = this.#addBlock(ssml);
    const index = firstOnPage(parts, range?.toString() ?? "");
    void this.#say(index < 0 ? parts.length : index);
  }

  pause() {
    this.#run++;
    this.#stopWords();
    this.#audio?.pause();
    this.opts.onState("paused");
  }

  /** Plays on from where it paused; after a new voice, the sentence again in that voice. */
  resume() {
    if (!this.#view?.tts || this.#lines.length === 0) return void this.start();
    this.opts.onState("playing");
    if (this.#restart) {
      this.#restart = false;
      return void this.#say(this.#index);
    }
    const audio = this.#audio;
    const at = audio && !audio.ended ? audio.currentTime : 0;
    void this.#say(this.#index, at);
  }

  /** A sentence back or on. */
  skip(direction: -1 | 1) {
    if (this.#lines.length === 0) return;
    this.opts.onState("playing");
    void this.#say(Math.max(0, this.#index + direction));
  }

  /** The speed is the audio's own: it changes at once. */
  rateChanged() {
    if (this.#audio) this.#audio.playbackRate = this.opts.rate();
  }

  /** Sentences already asked for are asked for again in the new voice. */
  voiceChanged() {
    for (const line of this.#lines) {
      void line.clip?.then((clip) => URL.revokeObjectURL(clip.url)).catch(() => {});
      line.clip = undefined;
    }
    this.#restart = true;
  }

  stop() {
    this.#run++;
    this.#stopWords();
    this.#audio?.pause();
    paintRange(this.#view, null);
    this.opts.onState("off");
  }
}
