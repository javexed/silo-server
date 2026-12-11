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

export const READ_ALOUD_SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

/** The next speed of the speed button, round to the slowest after the fastest. */
export function nextSpeed(rate: number): number {
  const next = READ_ALOUD_SPEEDS.find((speed) => speed > rate + 0.001);
  return next ?? READ_ALOUD_SPEEDS[0];
}

type VoiceLike = { lang: string; name: string; voiceURI: string; default?: boolean };

/** The voices for the book's language, best first; all voices when none match. */
export function voicesFor<V extends VoiceLike>(voices: readonly V[], lang: string): V[] {
  const base = lang.toLowerCase().split(/[-_]/)[0] ?? "";
  const matching = base
    ? voices.filter((voice) => voice.lang.toLowerCase().split(/[-_]/)[0] === base)
    : [];
  const list = matching.length > 0 ? matching : [...voices];
  const exact = lang.toLowerCase().replace("_", "-");
  return list.sort(
    (a, b) =>
      Number(b.lang.toLowerCase() === exact) - Number(a.lang.toLowerCase() === exact) ||
      a.name.localeCompare(b.name),
  );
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
