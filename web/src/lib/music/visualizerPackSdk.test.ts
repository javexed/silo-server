// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The pack author's preview builds a pack's document with a script of its
// own (internal/visualizerpacks/sdk/assemble.mjs), and the server with Go
// (document.go). Both are held to the same files: the Go test
// TestTemplateGolden writes and checks them, and this one checks the script.
const SDK = path.resolve(__dirname, "../../../../internal/visualizerpacks/sdk");

interface Assembler {
  FRAME_CSP: string;
  MAX_DOCUMENT_BYTES: number;
  readPackFolder(folder: string): Record<string, Buffer>;
  assemble(files: Record<string, Buffer>): { manifest: { id: string }; document: string };
}

describe("the pack preview's document", () => {
  const load = () =>
    import(/* @vite-ignore */ path.join(SDK, "assemble.mjs")) as Promise<Assembler>;

  it.each([
    ["template", "my-pack"],
    ["testdata/tricky", "tricky"],
  ])("of %s is the server's, byte for byte", async (folder, id) => {
    const { assemble, readPackFolder } = await load();
    const built = assemble(readPackFolder(path.join(SDK, folder)));
    expect(built.manifest.id).toBe(id);
    expect(built.document).toBe(
      readFileSync(path.join(SDK, "testdata", `${id}.frame.html`), "utf8"),
    );
  });

  it("is sent with the server's policy", async () => {
    const { FRAME_CSP } = await load();
    const source = readFileSync(path.join(SDK, "..", "document.go"), "utf8");
    const block = source.slice(
      source.indexOf("const FrameContentSecurityPolicy"),
      source.indexOf("// HelperName"),
    );
    expect(FRAME_CSP).toBe([...block.matchAll(/"([^"]*)"/g)].map((part) => part[1]).join(""));
  });

  it("is refused past the server's largest document, with the server's words", async () => {
    const { assemble, readPackFolder, MAX_DOCUMENT_BYTES } = await load();
    const source = readFileSync(path.join(SDK, "..", "document.go"), "utf8");
    const [, base, shift] = /const MaxDocumentBytes = (\d+) << (\d+)/.exec(source) ?? [];
    expect(MAX_DOCUMENT_BYTES).toBe(Number(base) * 2 ** Number(shift));
    const files = readPackFolder(path.join(SDK, "template"));
    // Within the unpacked limit, but each < is carried as six bytes.
    files["notes.txt"] = Buffer.alloc(5 * 1024 * 1024, "<");
    expect(() => assemble(files)).toThrow(
      /^archive: builds to a document of \d+ bytes, more than 25165824: a file's text is carried with each <, > and & as six bytes$/,
    );
    delete files["notes.txt"];
    expect(() => assemble(files)).not.toThrow();
  });

  it("is refused, as the server refuses it, for a script the pack does not have", async () => {
    const { assemble, readPackFolder } = await load();
    const files = readPackFolder(path.join(SDK, "template"));
    delete files["main.js"];
    expect(() => assemble(files)).toThrow(
      /names the script "main\.js", which is not a file of the pack/,
    );
  });
});
