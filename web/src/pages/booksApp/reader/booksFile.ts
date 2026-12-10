import type { FileVersion } from "@/api/types";
import { isReaderSupportedFile, readerFileFormat } from "@/reader/FoliateBookReader";

/** Books laid out as pages of images; the full site's reader has the tools for them. */
export const FIXED_LAYOUT_FORMATS = new Set(["pdf", "cbz", "cbr"]);

/** The file Silo Books reads of a book's versions: an EPUB first. */
export function chooseFile(files: readonly FileVersion[]): FileVersion | undefined {
  return (
    files.find((file) => readerFileFormat(file) === "epub") ??
    files.find((file) => isReaderSupportedFile(file))
  );
}

/** Whether Silo Books' own reader reads it (and so can keep it to read offline). */
export function readsInBooks(file: FileVersion | undefined): file is FileVersion {
  return file !== undefined && !FIXED_LAYOUT_FORMATS.has(readerFileFormat(file));
}
