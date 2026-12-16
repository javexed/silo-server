import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { useOnline } from "@/hooks/useOnline";
import { v2 } from "@/api/v2/request";

import { getVoiceClip, type VoiceClip, type VoicePack } from "@/lib/books/offlineStore";
import { storage } from "@/utils/storage";
import { useVoicePack } from "../offline/voicePack";
import { paintRange, showWord } from "./pageHighlight";
import { ServerVoiceEngine } from "./serverVoice";
import {
  firstOnPage,
  partAt,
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

export { READ_ALOUD_STYLE } from "./pageHighlight";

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
    showWord(this.#view, word);
  }

  #clearWordsTimer() {
    if (this.#wordsTimer !== null) window.clearTimeout(this.#wordsTimer);
    this.#wordsTimer = null;
  }

  #paint(range: Range | null) {
    paintRange(this.#view, range);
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

  /** Starts reading at the top of the page shown, or at sentence `at`. */
  async start(at?: Range | null) {
    const view = this.getView();
    if (!view?.initTTS) return;
    this.#view = view;
    const run = ++this.#run;
    // Speak at once, inside the tap: iOS only lets a page speak after a tap.
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(""));
    this.opts.onState("playing");
    try {
      await view.initTTS("sentence", undefined, this.#highlight);
    } catch {
      return this.stop();
    }
    if (run !== this.#run || !view.tts) return;
    const range = at ?? view.lastLocation?.range;
    let ssml: string | undefined;
    try {
      ssml = range ? view.tts.from(range) : view.tts.start();
    } catch {
      ssml = view.tts.start();
    }
    this.#useBlock(ssml);
    const text = range?.toString() ?? "";
    let index = at ? partAt(this.#block.parts, text) : firstOnPage(this.#block.parts, text);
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
    this.#paint(null);
    this.opts.onState("off");
  }
}

/** An iPhone or iPad (iPadOS says it is a Mac, with touch). */
export function isAppleTouchDevice(): boolean {
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  );
}

/** A Silo voice's id in the saved choice, apart from the device's voices. */
export const SERVER_VOICE_PREFIX = "silo:";

/** What read-aloud needs of the book: the server voice says only a book the reader can open. */
export type ReadAloudBook = {
  contentId: string;
  fileId: number;
  title: string;
  authors: string[];
  cover: Blob | null;
  /** The book's language from its metadata, "" when it names none. */
  lang: string;
};

function useServerVoices() {
  const online = useOnline();
  const query = useQuery({
    queryKey: ["books", "voices"],
    queryFn: ({ signal }) => v2("GET /api/v2/ebooks/voices", { signal }),
    enabled: online,
    staleTime: 10 * 60_000,
    retry: false,
  });
  return online && query.data?.available ? query.data : null;
}

/** The book's voice kept on this device: the voice, and a sentence's audio by its text. */
export type KeptVoice = { voice: string; find: (text: string) => Promise<VoiceClip | undefined> };

function keptVoiceOf(pack: VoicePack): KeptVoice {
  const byText = new Map<string, number>();
  pack.texts.forEach((text, index) => {
    if (!byText.has(text)) byText.set(text, index);
  });
  return {
    voice: pack.voice,
    find: async (text) => {
      const index = byText.get(text.trim());
      return index === undefined ? undefined : getVoiceClip(pack.key, index);
    },
  };
}

/**
 * A kept sentence, said by a narrator the server does not read with live (a
 * voice for downloads), stands for the voice the book was downloaded in: it
 * plays online too while that voice is chosen.
 */
export function keptAs<C extends { voice: string }>(
  clip: C | undefined,
  kept: KeptVoice | null,
  live: readonly string[],
): C | undefined {
  return clip && kept && !live.includes(clip.voice) ? { ...clip, voice: kept.voice } : clip;
}

/** The book's kept voice, made again only when another pack is kept, not as it fills. */
function useKeptVoice(contentId: string | undefined): KeptVoice | null {
  const pack = useVoicePack(contentId ?? "");
  const usable = pack && pack.kept > 0 ? pack : null;
  const key = usable ? `${usable.key} ${usable.voice} ${usable.startedAt}` : "";
  const [kept, setKept] = useState<{ key: string; voice: KeptVoice | null }>({
    key: "",
    voice: null,
  });
  if (kept.key !== key) setKept({ key, voice: usable ? keptVoiceOf(usable) : null });
  return kept.key === key ? kept.voice : null;
}

/**
 * The Silo voice to use, or null for the device's: one offered that speaks
 * the book's language; offline, the voice the book was downloaded with.
 */
export function pickServerVoice(
  offered: ServerVoices | null,
  kept: KeptVoice | null,
  failed: boolean,
  book: ReadAloudBook | null,
  voice: string | null,
): string | null {
  if (failed || !book) return null;
  if (!offered) {
    return kept && (voice === null || voice.startsWith(SERVER_VOICE_PREFIX)) ? kept.voice : null;
  }
  const fitting = serverVoicesFor(offered.voices, book.lang).map((option) =>
    option.id.slice(SERVER_VOICE_PREFIX.length),
  );
  const preferred = offered.default_voice ?? "";
  const fallback = fitting.includes(preferred) ? preferred : (fitting[0] ?? null);
  if (voice === null) return fallback;
  if (!voice.startsWith(SERVER_VOICE_PREFIX)) return null;
  const name = voice.slice(SERVER_VOICE_PREFIX.length);
  return fitting.includes(name) ? name : fallback;
}

/** The voices the server offers (GET /api/v2/ebooks/voices). */
type ServerVoices = { voices: readonly string[]; default_voice?: string };

/** The Silo voice this reader has chosen (the default when none), to download a book with. */
export function chosenServerVoice(offered: ServerVoices): string {
  return (
    pickServerVoice(offered, null, false, { lang: "" } as ReadAloudBook, loadPrefs().voice) ?? ""
  );
}

/**
 * Read-aloud with Silo's voice when the server has one and the device is
 * online (it plays with the screen locked and in Silent mode), else the
 * device's own voices. The reader chooses either in the voice list; a Silo
 * voice that stops answering hands over to the device's until the connection
 * comes back, and then takes over again.
 */
export function useReadAloud(getView: () => ReadAloudView | null, book: ReadAloudBook | null) {
  const deviceSupported = useMemo(speechAvailable, []);
  const server = useServerVoices();
  const kept = useKeptVoice(book?.contentId);
  const [serverFailed, setServerFailed] = useState(false);
  // A Silo voice that failed is tried again once the connection is back.
  const online = useOnline();
  const [wasOnline, setWasOnline] = useState(online);
  if (online !== wasOnline) {
    setWasOnline(online);
    if (online) setServerFailed(false);
  }
  const [state, setState] = useState<ReadAloudState>("off");
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [allVoices, setAllVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [lang, setLang] = useState("");
  const prefsRef = useRef(prefs);
  const voicesRef = useRef(allVoices);
  const bookRef = useRef(book);
  const serverRef = useRef(server);
  const keptRef = useRef(kept);
  useEffect(() => {
    prefsRef.current = prefs;
    voicesRef.current = allVoices;
    bookRef.current = book;
    serverRef.current = server;
    keptRef.current = kept;
  }, [prefs, allVoices, book, server, kept]);

  /** The Silo voice to use now, from the latest values (engines ask it as they go). */
  const serverVoiceFor = useCallback(
    (voice: string | null): string | null =>
      pickServerVoice(serverRef.current, keptRef.current, serverFailed, bookRef.current, voice),
    [serverFailed],
  );
  const usesServer = pickServerVoice(server, kept, serverFailed, book, prefs.voice) !== null;
  /** The kind of voice reading: handed over by the effect below when usesServer changes. */
  const usedServerRef = useRef(usesServer);

  const deviceRef = useRef<ReadAloudEngine | null>(null);
  const device = useCallback(() => {
    deviceRef.current ??= new ReadAloudEngine(getView, {
      prefs: () => {
        // A Silo voice chosen but not usable: the best device voice.
        const current = prefsRef.current;
        return current.voice?.startsWith(SERVER_VOICE_PREFIX)
          ? { ...current, voice: null }
          : current;
      },
      voices: () => voicesRef.current,
      onState: setState,
      onLang: setLang,
    });
    return deviceRef.current;
  }, [getView]);
  const serverEngineRef = useRef<ServerVoiceEngine | null>(null);
  const serverEngine = useCallback(() => {
    serverEngineRef.current ??= new ServerVoiceEngine(getView, {
      book: () => bookRef.current,
      voice: () => serverVoiceFor(prefsRef.current.voice) ?? "",
      kept: async (text) => {
        const kept = keptRef.current;
        return keptAs(await kept?.find(text), kept, serverRef.current?.voices ?? []);
      },
      rate: () => prefsRef.current.rate,
      onState: setState,
      onLang: setLang,
      onFail: (at) => {
        usedServerRef.current = false;
        setServerFailed(true);
        if (deviceSupported) void device().start(at);
      },
    });
    return serverEngineRef.current;
  }, [getView, serverVoiceFor, device, deviceSupported]);
  const engine = useCallback(
    () => (usesServer ? serverEngine() : device()),
    [usesServer, serverEngine, device],
  );

  // The kind of voice changed under a reading (the connection went or came
  // back, or the server's voices arrived): the other one reads on.
  useEffect(() => {
    const before = usedServerRef.current;
    usedServerRef.current = usesServer;
    if (before === usesServer || state === "off") return;
    (before ? serverEngine() : device()).stop();
    void (usesServer ? serverEngine() : device()).start();
  }, [usesServer, state, serverEngine, device]);

  useEffect(() => {
    if (!deviceSupported) return;
    const load = () => setAllVoices(window.speechSynthesis.getVoices());
    load();
    window.speechSynthesis.addEventListener("voiceschanged", load);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", load);
  }, [deviceSupported]);

  useEffect(
    () => () => {
      deviceRef.current?.stop();
      serverEngineRef.current?.stop();
    },
    [],
  );

  useMediaSession(book, state, engine);

  const choose = useCallback(
    (next: Partial<Prefs>) => {
      const before = serverVoiceFor(prefsRef.current.voice) !== null;
      const merged = { ...prefsRef.current, ...next };
      prefsRef.current = merged;
      setPrefs(merged);
      storage.set(storage.KEYS.BOOKS_APP_READ_ALOUD, JSON.stringify(merged));
      const after = serverVoiceFor(merged.voice) !== null;
      usedServerRef.current = after;
      if (state !== "off" && before !== after) {
        // From one kind of voice to the other: the other one reads on.
        (before ? serverEngine() : device()).stop();
        void (after ? serverEngine() : device()).start();
        return;
      }
      const current = after ? serverEngine() : device();
      if (next.voice !== undefined) current.voiceChanged();
      if (after && next.voice === undefined)
        return current instanceof ServerVoiceEngine ? current.rateChanged() : undefined;
      // Say the sentence again in the new speed or voice.
      if (state === "playing") current.resume();
    },
    [serverVoiceFor, serverEngine, device, state],
  );

  const serverVoices = useMemo(() => {
    if (serverFailed) return [];
    if (server) return serverVoicesFor(server.voices, book?.lang || lang);
    // Offline: the voice the book was downloaded with.
    return kept ? serverVoicesFor([kept.voice], "") : [];
  }, [server, kept, serverFailed, book?.lang, lang]);

  return {
    supported: deviceSupported || ((server !== null || kept !== null) && book !== null),
    state,
    /** Whether Silo's voice reads, which Silent mode doesn't mute. */
    serverVoice: usesServer,
    rate: prefs.rate,
    voice: prefs.voice,
    voices: useMemo(() => voicesFor(allVoices, lang), [allVoices, lang]),
    serverVoices,
    start: () => void engine().start(),
    pause: () => engine().pause(),
    resume: () => engine().resume(),
    skip: (direction: -1 | 1) => engine().skip(direction),
    stop: () => engine().stop(),
    setRate: (rate: number) => choose({ rate }),
    setVoice: (voice: string | null) => choose({ voice }),
  };
}

/** Kokoro's voice names start with their language: af_heart is American English. */
const KOKORO_LANGS: Record<string, string> = {
  a: "en-US",
  b: "en-GB",
  e: "es",
  f: "fr",
  h: "hi",
  i: "it",
  j: "ja",
  p: "pt-BR",
  z: "zh",
};

/** Voices of other engines Silo may offer, by the name their server lists. */
const KNOWN_VOICES: Record<string, { name: string; lang: string }> = {
  chatterbox: { name: "Chatterbox", lang: "en" },
};

export type ServerVoiceOption = { id: string; name: string; lang: string };

/** Silo's voices for the book's language (all when either is unknown), named readably. */
export function serverVoicesFor(voices: readonly string[], lang: string): ServerVoiceOption[] {
  const primary = lang.split("-")[0]?.toLowerCase() ?? "";
  return voices
    .map((voice) => {
      const known = KNOWN_VOICES[voice];
      if (known) return { id: SERVER_VOICE_PREFIX + voice, ...known };
      const kokoro = /^([a-z])[fm]_([a-z0-9_]+)$/.exec(voice);
      const voiceLang = kokoro ? (KOKORO_LANGS[kokoro[1]!] ?? "") : "";
      const name = kokoro
        ? kokoro[2]!
            .split("_")
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
            .join(" ")
        : voice;
      return { id: SERVER_VOICE_PREFIX + voice, name, lang: voiceLang };
    })
    .filter((voice) => !primary || !voice.lang || voice.lang.split("-")[0] === primary);
}

/** The lock screen's and headphones' controls, and what they show, while reading aloud. */
function useMediaSession(
  book: ReadAloudBook | null,
  state: ReadAloudState,
  engine: () => { pause(): void; resume(): void; skip(direction: -1 | 1): void; stop(): void },
) {
  const engineRef = useRef(engine);
  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);
  useEffect(() => {
    const session = typeof navigator !== "undefined" ? navigator.mediaSession : undefined;
    if (!session || state === "off" || !book) return;
    const cover = book.cover ? URL.createObjectURL(book.cover) : null;
    session.metadata = new MediaMetadata({
      title: book.title,
      artist: book.authors.join(", "),
      artwork: cover ? [{ src: cover, type: book.cover?.type }] : [],
    });
    const actions: [MediaSessionAction, () => void][] = [
      ["play", () => engineRef.current().resume()],
      ["pause", () => engineRef.current().pause()],
      ["previoustrack", () => engineRef.current().skip(-1)],
      ["nexttrack", () => engineRef.current().skip(1)],
      ["stop", () => engineRef.current().stop()],
    ];
    for (const [action, handler] of actions) {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // An action this browser does not offer.
      }
    }
    return () => {
      for (const [action] of actions) {
        try {
          session.setActionHandler(action, null);
        } catch {
          // As above.
        }
      }
      session.metadata = null;
      if (cover) URL.revokeObjectURL(cover);
    };
  }, [book, state === "off"]); // eslint-disable-line react-hooks/exhaustive-deps -- set once per listening, not per pause
  useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.mediaSession)
      navigator.mediaSession.playbackState =
        state === "playing" ? "playing" : state === "paused" ? "paused" : "none";
  }, [state]);
}
