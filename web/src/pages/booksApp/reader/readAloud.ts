// Read aloud, the parts that need no browser speech: what to say, in which
// voice and how fast. useReadAloud.ts does the speaking.

/** One stretch of speech: a sentence, with the engine's mark that highlights it. */
export type Spoken = { mark: string | null; text: string };

/**
 * The sentences of one block of the book, from the SSML foliate's read-aloud
 * module (vendor/foliate-js/tts.js) gives: a `<mark name>` stands before each
 * sentence. Text before the first mark has no mark.
 */
export function ssmlToSpoken(ssml: string | undefined): { lang: string; parts: Spoken[] } {
  if (!ssml) return { lang: "", parts: [] };
  const doc = new DOMParser().parseFromString(ssml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) return { lang: "", parts: [] };
  const root = doc.documentElement;
  const lang = root.getAttributeNS("http://www.w3.org/XML/1998/namespace", "lang") ?? "";
  const parts: Spoken[] = [];
  let current: Spoken = { mark: null, text: "" };
  const walk = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE) {
        current.text += child.nodeValue ?? "";
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if ((child as Element).localName === "mark") {
          parts.push(current);
          current = { mark: (child as Element).getAttribute("name"), text: "" };
        } else if ((child as Element).localName === "break") {
          current.text += " ";
        } else {
          walk(child);
        }
      }
    }
  };
  walk(root);
  parts.push(current);
  return {
    lang,
    parts: parts
      .map((part) => ({ ...part, text: part.text.replace(/\s+/g, " ").trim() }))
      .filter((part) => /[\p{L}\p{N}]/u.test(part.text)),
  };
}

const words = (text: string) =>
  text
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toLowerCase();

/**
 * Where on the page shown to start: the first sentence that begins on it,
 * found by its opening words; -1 when every sentence of the block began
 * before the page (foliate's from() then gives the whole paragraph that runs
 * onto the page).
 */
export function firstOnPage(parts: readonly Spoken[], pageText: string): number {
  const page = words(pageText);
  if (!page) return 0;
  return parts.findIndex((part) => {
    const head = words(part.text).slice(0, 40);
    return head !== "" && page.includes(head);
  });
}

/** The part that is this sentence, else the first one on the page it is part of. */
export function partAt(parts: readonly Spoken[], sentence: string): number {
  const said = words(sentence);
  const exact = said ? parts.findIndex((part) => words(part.text) === said) : -1;
  return exact >= 0 ? exact : firstOnPage(parts, sentence);
}

export const READ_ALOUD_SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

/** The next speed of the speed button, round to the slowest after the fastest. */
export function nextSpeed(rate: number): number {
  const next = READ_ALOUD_SPEEDS.find((speed) => speed > rate + 0.001);
  return next ?? READ_ALOUD_SPEEDS[0];
}

type VoiceLike = { lang: string; name: string; voiceURI: string; default?: boolean };

/**
 * How natural a voice sounds, as its name or URI says: Apple's downloadable
 * Premium and Enhanced voices (and other browsers' neural ones) first, the
 * small compact voices next, the old synthesized ones last.
 */
export type VoiceQuality = "premium" | "enhanced" | "standard" | "basic";

const QUALITY_RANK: Record<VoiceQuality, number> = {
  premium: 3,
  enhanced: 2,
  standard: 1,
  basic: 0,
};

/** Apple's voices made for effect (singing, whispering, robots), not for reading. */
const NOVELTY_VOICES = new Set([
  "albert",
  "bad news",
  "bahh",
  "bells",
  "boing",
  "bubbles",
  "cellos",
  "good news",
  "jester",
  "organ",
  "superstar",
  "trinoids",
  "whisper",
  "wobble",
  "zarvox",
]);

export function voiceQuality(voice: VoiceLike): VoiceQuality {
  const id = `${voice.voiceURI} ${voice.name}`.toLowerCase();
  if (id.includes("premium")) return "premium";
  if (/enhanced|neural|\(natural\)/.test(id)) return "enhanced";
  if (/eloquence|speech\.synthesis\.voice/.test(id)) return "basic";
  return "standard";
}

/** A voice's name without the quality some browsers add to it ("Ava (Premium)"). */
export function voiceName(voice: VoiceLike): string {
  return voice.name.replace(/\s*\((premium|enhanced)\)\s*$/i, "");
}

/**
 * The voices for the book's language, best first: the most natural, then the
 * exact dialect, then the device's default; all voices when none match.
 * Voices made for effect are left out.
 */
export function voicesFor<V extends VoiceLike>(voices: readonly V[], lang: string): V[] {
  const readable = voices.filter((voice) => !NOVELTY_VOICES.has(voiceName(voice).toLowerCase()));
  const base = lang.toLowerCase().split(/[-_]/)[0] ?? "";
  const matching = base
    ? readable.filter((voice) => voice.lang.toLowerCase().split(/[-_]/)[0] === base)
    : [];
  const list = matching.length > 0 ? matching : [...readable];
  const exact = lang.toLowerCase().replace("_", "-");
  const dialect = (voice: V) => voice.lang.toLowerCase().replace("_", "-") === exact;
  return list.sort(
    (a, b) =>
      QUALITY_RANK[voiceQuality(b)] - QUALITY_RANK[voiceQuality(a)] ||
      Number(dialect(b)) - Number(dialect(a)) ||
      Number(!!b.default) - Number(!!a.default) ||
      a.name.localeCompare(b.name),
  );
}

/**
 * The voice used when none is chosen: the best for the language when it is a
 * Premium or Enhanced one; otherwise the device's own default (undefined).
 */
export function bestVoice<V extends VoiceLike>(voices: readonly V[], lang: string): V | undefined {
  const best = voicesFor(voices, lang)[0];
  return best && QUALITY_RANK[voiceQuality(best)] >= QUALITY_RANK.enhanced ? best : undefined;
}

/**
 * A word, for following the voice: letters and digits, with the apostrophes,
 * hyphens and points inside a word ("don't", "a-piece", "U.S"). A dash or
 * quote on its own is not one, said or shown.
 */
const WORD = /[\p{L}\p{N}]+(?:['’\-.][\p{L}\p{N}]+)*/gu;

/**
 * Which word of the sentence the voice is at, from the character it reports
 * (a speech boundary's charIndex): the word that holds it, else the next one;
 * -1 past the last.
 */
export function wordIndexAt(text: string, charIndex: number): number {
  let index = 0;
  for (const match of text.matchAll(WORD)) {
    if (match.index + match[0].length > charIndex) return index;
    index++;
  }
  return -1;
}

/**
 * The words of a sentence on the page, in order, as ranges to highlight: the
 * same words wordIndexAt counts in what is said, so the n-th said is the n-th
 * shown. A word may run across elements (<i>a</i>bout).
 */
export function wordRanges(sentence: Range): Range[] {
  const doc = sentence.startContainer.ownerDocument;
  if (!doc) return [];
  const root = sentence.commonAncestorContainer;
  const nodes: { node: Text; start: number; end: number; at: number }[] = [];
  let text = "";
  const add = (node: Text) => {
    const start = node === sentence.startContainer ? sentence.startOffset : 0;
    const end = node === sentence.endContainer ? sentence.endOffset : node.data.length;
    if (end <= start) return;
    nodes.push({ node, start, end, at: text.length });
    text += node.data.slice(start, end);
  };
  if (root.nodeType === Node.TEXT_NODE) add(root as Text);
  else {
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (sentence.intersectsNode(node)) add(node as Text);
    }
  }
  const point = (at: number, isEnd: boolean) => {
    const found =
      nodes.find((n) => (isEnd ? at <= n.at + n.end - n.start : at < n.at + n.end - n.start)) ??
      nodes[nodes.length - 1];
    return found ? { node: found.node, offset: found.start + (at - found.at) } : null;
  };
  const ranges: Range[] = [];
  for (const match of text.matchAll(WORD)) {
    const start = point(match.index, false);
    const end = point(match.index + match[0].length, true);
    if (!start || !end) continue;
    const range = doc.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    ranges.push(range);
  }
  return ranges;
}
