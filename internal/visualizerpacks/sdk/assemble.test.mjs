// The preview's document is the server's, byte for byte: the same two packs
// the Go test builds (TestTemplateGolden, packs_test.go) against the same
// files. Run by the web client's vitest (web/src/lib/music/visualizerPackSdk.test.ts)
// and by `node --test` in this folder.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { assemble, FRAME_CSP, readPackFolder } from "./assemble.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

for (const [folder, id] of [["template", "my-pack"], ["testdata/tricky", "tricky"]]) {
  test(`${folder} builds to the document the server builds`, () => {
    const built = assemble(readPackFolder(path.join(HERE, folder)));
    assert.equal(built.manifest.id, id);
    assert.equal(built.document, readFileSync(path.join(HERE, "testdata", `${id}.frame.html`), "utf8"));
  });
}

test("the preview sends the server's policy", () => {
  const source = readFileSync(path.join(HERE, "..", "document.go"), "utf8");
  const policy = [...source.slice(source.indexOf("const FrameContentSecurityPolicy"), source.indexOf("// HelperName")).matchAll(/"([^"]*)"/g)].map((part) => part[1]).join("");
  assert.equal(FRAME_CSP, policy);
});

test("a pack that names a script it does not have is refused as the server refuses it", () => {
  const files = readPackFolder(path.join(HERE, "template"));
  delete files["main.js"];
  assert.throws(() => assemble(files), /names the script "main\.js", which is not a file of the pack/);
});
