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
