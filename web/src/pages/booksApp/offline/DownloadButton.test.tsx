import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import DownloadButton from "./DownloadButton";

const auth = vi.hoisted(() => ({
  user: { download_allowed: true } as { download_allowed: boolean } | null,
}));
const download = vi.hoisted(() => ({ state: "none" as string }));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth }));
vi.mock("@/lib/books/offlineApp", () => ({ offlineAppAvailable: () => true }));
vi.mock("../reader/booksFile", () => ({
  chooseFile: (files: readonly unknown[]) => files[0],
  readsInBooks: (file: unknown) => file !== undefined,
}));
vi.mock("./downloads", () => ({
  useBookDownload: () => ({ state: download.state, start: vi.fn(), remove: vi.fn() }),
}));
vi.mock("./VoiceDownload", () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  auth.user = { download_allowed: true };
  download.state = "none";
});

const book = { contentId: "book", title: "A Book", authors: [], posterUrl: undefined };
const versions = [{ id: 1 }] as never;

it("offers a download only to an account that may download", () => {
  render(<DownloadButton book={book} versions={versions} />);
  expect(screen.getAllByRole("button")).toHaveLength(1);
  cleanup();

  auth.user = { download_allowed: false };
  const { container } = render(<DownloadButton book={book} versions={versions} />);
  expect(container).toBeEmptyDOMElement();
});

it("still lets a book kept before the permission went be removed", () => {
  auth.user = { download_allowed: false };
  download.state = "downloaded";
  render(<DownloadButton book={book} versions={versions} />);
  expect(screen.getAllByRole("button")).toHaveLength(1);
});
