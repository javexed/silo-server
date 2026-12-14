import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";

import type { UserLibrary } from "@/api/types";
import BooksSidebarLink from "./BooksSidebarLink";

const libraries = [
  { id: 3, type: "music", name: "Music" },
  { id: 7, type: "ebook", name: "Ebooks" },
] as unknown as UserLibrary[];

function at(path: string, show = true) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <BooksSidebarLink libraries={libraries} show={show} />
    </MemoryRouter>,
  );
}

it("shows on an ebook library's pages", () => {
  at("/library/7");
  expect(screen.getByRole("link", { name: "Open in Silo Books" })).toBeTruthy();
});

it("shows on an item opened from an ebook library", () => {
  at("/item/abc?libraryId=7");
  expect(screen.getByRole("link", { name: "Open in Silo Books" })).toBeTruthy();
});

it("hides elsewhere and on the collapsed rail", () => {
  at("/library/3").unmount();
  at("/");
  at("/library/7", false);
  expect(screen.queryByRole("link", { name: "Open in Silo Books" })).toBeNull();
});
