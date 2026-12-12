/**
 * The read-aloud highlight in the book's pages, shared by both voices: the
 * device's (useReadAloud) and Silo's (serverVoice).
 */

/** The parts of foliate's view the highlight needs. */
export type HighlightView = HTMLElement & {
  renderer?: HTMLElement & {
    scrollToAnchor?: (anchor: Range, select?: boolean) => Promise<void>;
    getContents?: () => { doc: Document }[];
  };
};

/** The highlight's name; booksApp.css can't reach the book's frames, so its look is in READ_ALOUD_STYLE. */
const HIGHLIGHT = "silo-read-aloud";
export const READ_ALOUD_STYLE = `::highlight(${HIGHLIGHT}) { background-color: rgb(250 204 21 / 0.35); color: inherit; }`;

/** Highlights a range of the book, or clears the highlight. */
export function paintRange(view: HighlightView | null, range: Range | null) {
  for (const { doc } of view?.renderer?.getContents?.() ?? []) {
    doc.defaultView?.CSS?.highlights?.delete(HIGHLIGHT);
  }
  if (!range) return;
  const win = range.startContainer.ownerDocument?.defaultView as
    | (Window & typeof globalThis)
    | null;
  if (win?.CSS?.highlights && win.Highlight)
    win.CSS.highlights.set(HIGHLIGHT, new win.Highlight(range));
}

/** Whether a range of the book is on the page shown. */
export function rangeShown(view: HighlightView | null, range: Range): boolean {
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

/** Highlights a word, turning the page when it is not on the one shown. */
export function showWord(view: HighlightView | null, word: Range) {
  paintRange(view, word);
  if (!rangeShown(view, word)) void view?.renderer?.scrollToAnchor?.(word);
}
