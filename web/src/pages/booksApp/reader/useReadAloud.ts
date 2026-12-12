import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { storage } from "@/utils/storage";
import {
  firstOnPage,
  READ_ALOUD_SPEEDS,
  ssmlToSpoken,
  bestVoice,
  voicesFor,
  wordIndexAt,
  wordRanges,
  type Spoken,
} from "./readAloud";

/** The parts of foliate's read-aloud module the reader uses (vendor/foliate-js/tts.js). */
type FoliateTTS = {
  doc: Document;
  start(): string | undefined;
  from(range: Range): string | undefined;
  next(paused?: boolean): string | undefined;
  prev(paused?: boolean): string | undefined;
  setMark(mark: string): Range | undefined;
};
export type ReadAloudView = HTMLElement & {
  tts?: FoliateTTS | null;
  initTTS?: (
    granularity?: string,
    nodeFilter?: undefined,
    highlighter?: (range: Range) => void,
  ) => Promise<void>;
  lastLocation?: { range?: Range } | null;
  renderer?: HTMLElement & {
    nextSection?: () => Promise<void>;
    scrollToAnchor?: (anchor: Range, select?: boolean) => Promise<void>;
    getContents?: () => { doc: Document }[];
  };
};

export type ReadAloudState = "off" | "playing" | "paused";
type Prefs = { rate: number; voice: string | null };

/** The highlight's name; booksApp.css can't reach the book's frames, so its look is in READ_ALOUD_STYLE. */
const HIGHLIGHT = "silo-read-aloud";
export const READ_ALOUD_STYLE = `::highlight(${HIGHLIGHT}) { background-color: rgb(250 204 21 / 0.35); color: inherit; }`;

function loadPrefs(): Prefs {
  try {
    const saved = JSON.parse(
      storage.get(storage.KEYS.BOOKS_APP_READ_ALOUD) ?? "{}",
    ) as Partial<Prefs>;
    const rate = READ_ALOUD_SPEEDS.find((speed) => speed === saved.rate) ?? 1;
    return { rate, voice: typeof saved.voice === "string" ? saved.voice : null };
  } catch {
    return { rate: 1, voice: null };
  }
}

function speechAvailable(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    "SpeechSynthesisUtterance" in window
  );
}

/** How long a sentence may be heard without the voice telling its words before the sentence is highlighted instead. */
const WORDS_WAIT_MS = 800;

/**
 * Speaks the book with the browser's own voices (on the device, so offline
 * too), a sentence at a time: the word being said is highlighted, as the
 * voice tells where each starts, and the page turns to keep it in view, on
 * into the next chapter. A voice that tells no words gets the sentence
 * highlighted instead. Pausing stops the speech and playing again starts
 * the same sentence over, which works the same in every browser (some can't
 * pause speech, and a phone may drop it when the screen locks).
 */
class ReadAloudEngine {
  #run = 0;
  #block: { lang: string; parts: Spoken[] } = { lang: "", parts: [] };
  #index = 0;
  #view: ReadAloudView | null = null;
  /** The sentence being said, and its words on the page once asked for. */
  #sentence: Range | null = null;
  #words: Range[] | null = null;
  /** Whether the voice tells its words; assumed until a sentence passes without. */
  #wordsTold = true;
  #wordsTimer: number | null = null;

  constructor(
    private readonly getView: () => ReadAloudView | null,
    private readonly opts: {
      prefs: () => Prefs;
      voices: () => SpeechSynthesisVoice[];
      onState: (state: ReadAloudState) => void;
      onLang: (lang: string) => void;
    },
  ) {}

  /** foliate's highlighter, given each sentence as its mark is set. */
  #highlight = (range: Range) => {
    this.#sentence = range;
    this.#words = null;
    this.#paint(this.#wordsTold ? null : range);
    void this.#view?.renderer?.scrollToAnchor?.(range);
  };

  #word(text: string, charIndex: number) {
    const sentence = this.#sentence;
    if (!sentence) return;
    this.#words ??= wordRanges(sentence);
    const word = this.#words[wordIndexAt(text, charIndex)];
    if (!word) return;
    this.#paint(word);
    if (!this.#shown(word)) void this.#view?.renderer?.scrollToAnchor?.(word);
  }

  /** Whether a range of the book is on the page shown. */
  #shown(range: Range): boolean {
    const view = this.#view;
    const rect = range.getClientRects()[0];
    const frame = range.startContainer.ownerDocument?.defaultView?.frameElement;
    if (!view || !rect || !frame) return true;
    const at = frame.getBoundingClientRect();
    const box = view.getBoundingClientRect();
    const left = at.left + rect.left;
    const top = at.top + rect.top;
    return (
      left >= box.left - 1 &&
      left + rect.width <= box.right + 1 &&
      top >= box.top - 1 &&
      top + rect.height <= box.bottom + 1
    );
  }

  #clearWordsTimer() {
    if (this.#wordsTimer !== null) window.clearTimeout(this.#wordsTimer);
    this.#wordsTimer = null;
  }

  #paint(range: Range | null) {
    for (const { doc } of this.#view?.renderer?.getContents?.() ?? []) {
      doc.defaultView?.CSS?.highlights?.delete(HIGHLIGHT);
    }
    if (!range) return;
    const win = range.startContainer.ownerDocument?.defaultView as
      | (Window & typeof globalThis)
      | null;
    if (win?.CSS?.highlights && win.Highlight)
      win.CSS.highlights.set(HIGHLIGHT, new win.Highlight(range));
  }

  #useBlock(ssml: string | undefined) {
    this.#block = ssmlToSpoken(ssml);
    if (this.#block.lang) this.opts.onLang(this.#block.lang);
  }

  #speak(index: number) {
    const run = this.#run;
    const part = this.#block.parts[index];
    if (!part) {
      void this.#advance(run);
      return;
    }
    this.#index = index;
    if (part.mark) this.#view?.tts?.setMark(part.mark);
    const utterance = new SpeechSynthesisUtterance(part.text);
    const prefs = this.opts.prefs();
    utterance.rate = prefs.rate;
    if (this.#block.lang) utterance.lang = this.#block.lang;
    // Unchosen, the most natural voice installed for the language, if there is one.
    const voice = prefs.voice
      ? this.opts.voices().find((v) => v.voiceURI === prefs.voice)
      : bestVoice(this.opts.voices(), this.#block.lang || navigator.language);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    }
    let told = false;
    utterance.onstart = () => {
      if (run !== this.#run || !this.#wordsTold) return;
      this.#clearWordsTimer();
      this.#wordsTimer = window.setTimeout(() => {
        if (run !== this.#run || told) return;
        // This voice tells no words: the sentence is highlighted instead.
        this.#wordsTold = false;
        if (this.#sentence) this.#paint(this.#sentence);
      }, WORDS_WAIT_MS);
    };
    utterance.onboundary = (event) => {
      if (run !== this.#run || (event.name && event.name !== "word")) return;
      told = true;
      if (!this.#wordsTold) this.#wordsTold = true;
      this.#word(part.text, event.charIndex);
    };
    utterance.onend = () => {
      if (run === this.#run) this.#speak(index + 1);
    };
    utterance.onerror = (event) => {
      if (run !== this.#run || event.error === "interrupted" || event.error === "canceled") return;
      this.stop();
    };
    window.speechSynthesis.speak(utterance);
  }

  /** On from the end of a block: the next block, or the next chapter's first. */
  async #advance(run: number) {
    const view = this.#view;
    const tts = view?.tts;
    if (!view || !tts) return this.stop();
    const ssml = tts.next();
    if (ssml !== undefined) {
      this.#useBlock(ssml);
      return this.#speak(0);
    }
    try {
      await view.renderer?.nextSection?.();
      if (run !== this.#run) return;
      await view.initTTS?.("sentence", undefined, this.#highlight);
    } catch {
      return this.stop();
    }
    if (run !== this.#run) return;
    if (!view.tts || view.tts === tts) return this.stop(); // the end of the book
    this.#useBlock(view.tts.start());
    this.#speak(0);
  }

  /** Starts reading at the top of the page shown. */
  async start() {
    const view = this.getView();
    if (!view?.initTTS) return;
    this.#view = view;
    const run = ++this.#run;
    // Sound as a player does, in Silent mode too; then speak at once, inside
    // the tap: iOS only lets a page speak after a tap.
    setAudioSession("playback");
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(""));
    this.opts.onState("playing");
    try {
      await view.initTTS("sentence", undefined, this.#highlight);
    } catch {
      return this.stop();
    }
    if (run !== this.#run || !view.tts) return;
    const range = view.lastLocation?.range;
    let ssml: string | undefined;
    try {
      ssml = range ? view.tts.from(range) : view.tts.start();
    } catch {
      ssml = view.tts.start();
    }
    this.#useBlock(ssml);
    let index = firstOnPage(this.#block.parts, range?.toString() ?? "");
    if (index < 0) {
      const after = view.tts.next();
      if (after !== undefined) this.#useBlock(after);
      index = 0;
    }
    this.#speak(index);
  }

  pause() {
    this.#run++;
    window.speechSynthesis.cancel();
    this.opts.onState("paused");
  }

  /** Plays on from the sentence it stopped in, said again from its start. */
  resume() {
    if (!this.#view?.tts) return void this.start();
    this.#run++;
    window.speechSynthesis.cancel();
    this.opts.onState("playing");
    this.#speak(this.#index);
  }

  /** A sentence back or on, crossing into the block before or after. */
  skip(direction: -1 | 1) {
    const tts = this.#view?.tts;
    if (!tts) return;
    this.#run++;
    window.speechSynthesis.cancel();
    let index = this.#index + direction;
    if (index < 0) {
      const ssml = tts.prev();
      if (ssml !== undefined) {
        this.#useBlock(ssml);
        index = Math.max(0, this.#block.parts.length - 1);
      } else {
        index = 0;
      }
    }
    this.opts.onState("playing");
    this.#speak(index);
  }

  /** Another voice: whether it tells its words is found out again. */
  voiceChanged() {
    this.#wordsTold = true;
  }

  stop() {
    this.#run++;
    this.#clearWordsTimer();
    if (speechAvailable()) window.speechSynthesis.cancel();
    setAudioSession("auto");
    this.#paint(null);
    this.opts.onState("off");
  }
}

/**
 * Safari's Audio Session API: "playback" is how music and video sound, past
 * the silent switch; the page's default leaves speech silent in Silent mode.
 */
type AudioSessionNavigator = Navigator & { audioSession?: { type: string } };

function setAudioSession(type: "playback" | "auto") {
  const session = (navigator as AudioSessionNavigator).audioSession;
  if (!session) return;
  try {
    session.type = type;
  } catch {
    // not settable here
  }
}

/** An iPhone or iPad (iPadOS says it is a Mac, with touch). */
export function isAppleTouchDevice(): boolean {
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  );
}

export function useReadAloud(getView: () => ReadAloudView | null) {
  const supported = useMemo(speechAvailable, []);
  const [state, setState] = useState<ReadAloudState>("off");
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [allVoices, setAllVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [lang, setLang] = useState("");
  const prefsRef = useRef(prefs);
  const voicesRef = useRef(allVoices);
  useEffect(() => {
    prefsRef.current = prefs;
    voicesRef.current = allVoices;
  }, [prefs, allVoices]);

  const engineRef = useRef<ReadAloudEngine | null>(null);
  const engine = useCallback(() => {
    engineRef.current ??= new ReadAloudEngine(getView, {
      prefs: () => prefsRef.current,
      voices: () => voicesRef.current,
      onState: setState,
      onLang: setLang,
    });
    return engineRef.current;
  }, [getView]);

  useEffect(() => {
    if (!supported) return;
    const load = () => setAllVoices(window.speechSynthesis.getVoices());
    load();
    window.speechSynthesis.addEventListener("voiceschanged", load);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", load);
  }, [supported]);

  useEffect(() => () => engineRef.current?.stop(), []);

  const choose = useCallback(
    (next: Partial<Prefs>) => {
      const merged = { ...prefsRef.current, ...next };
      prefsRef.current = merged;
      setPrefs(merged);
      storage.set(storage.KEYS.BOOKS_APP_READ_ALOUD, JSON.stringify(merged));
      if (next.voice !== undefined) engine().voiceChanged();
      // Say the sentence again in the new speed or voice.
      if (state === "playing") engine().resume();
    },
    [engine, state],
  );

  return {
    supported,
    state,
    rate: prefs.rate,
    voice: prefs.voice,
    voices: useMemo(() => voicesFor(allVoices, lang), [allVoices, lang]),
    start: () => void engine().start(),
    pause: () => engine().pause(),
    resume: () => engine().resume(),
    skip: (direction: -1 | 1) => engine().skip(direction),
    stop: () => engine().stop(),
    setRate: (rate: number) => choose({ rate }),
    setVoice: (voice: string | null) => choose({ voice }),
  };
}
