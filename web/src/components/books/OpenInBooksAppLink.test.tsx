import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";

import OpenInBooksAppLink from "./OpenInBooksAppLink";
import { storage } from "@/utils/storage";

it("opens Silo Books on the library it was followed from", () => {
  const onNavigate = vi.fn();
  render(
    <MemoryRouter>
      <OpenInBooksAppLink libraryId={7} onNavigate={onNavigate} />
    </MemoryRouter>,
  );
  const link = screen.getByRole("link", { name: "Open in Silo Books" });
  expect(link.getAttribute("href")).toBe("/read/");
  fireEvent.click(link);
  expect(storage.get(storage.KEYS.BOOKS_APP_LIBRARY)).toBe("7");
  expect(onNavigate).toHaveBeenCalledOnce();
});
