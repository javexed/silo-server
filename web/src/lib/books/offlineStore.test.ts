import { describe, expect, it } from "vitest";

import { downloadKey, newerProgress } from "./offlineStore";

describe("Silo Books' downloads", () => {
  it("keys a download by profile and book", () => {
    expect(downloadKey("7", "155")).toBe("7:155");
  });

  it("opens at the newer of this device's place and the server's", () => {
    const local = { updatedAt: "2026-12-10T10:00:00.000Z" };
    expect(newerProgress(local, { updated_at: "2026-12-10T09:00:00Z" })).toBe("local");
    expect(newerProgress(local, { updated_at: "2026-12-10T11:00:00Z" })).toBe("server");
    expect(newerProgress(local, { updated_at: "2026-12-10T10:00:00Z" })).toBe("local");
    expect(newerProgress(local, null)).toBe("local");
    expect(newerProgress(null, { updated_at: "2026-12-10T11:00:00Z" })).toBe("server");
    expect(newerProgress(local, {})).toBe("local");
    expect(newerProgress(null, null)).toBeNull();
  });
});
