// Builds the one HTML document a pack is served as, the way the server does
// (internal/visualizerpacks/document.go): the entry page with the scripts and
// stylesheets it names set into it, and the pack's other files carried in a
// data element. The preview (preview.mjs) shows a pack with it. The server
// checks more when a pack is uploaded (the manifest's every field, the size);
// what both build from the same pack is the same text, byte for byte, which
// the repository's tests hold them to.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** The policy the server sends with a pack's document: FrameContentSecurityPolicy in document.go. */
/** The largest document a pack may build to, as the server's MaxDocumentBytes (document.go). */
export const MAX_DOCUMENT_BYTES = 24 << 20;

export const FRAME_CSP =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:; " +
  "style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; " +
  "worker-src blob:; child-src blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; " +
  "frame-ancestors 'self'";

const TEXT = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".txt": "text/plain", ".md": "text/markdown", ".glsl": "text/plain", ".vert": "text/plain", ".frag": "text/plain", ".wgsl": "text/plain", ".milk": "text/plain" };
const BINARY = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".woff2": "font/woff2" };
const PLAIN = ["LICENSE", "NOTICE", "README"];

function typeOf(name) {
  const base = path.posix.basename(name);
  if (PLAIN.includes(base)) return { media: "text/plain", text: true };
  const extension = path.posix.extname(base).toLowerCase();
  if (TEXT[extension]) return { media: TEXT[extension], text: true };
  if (BINARY[extension]) return { media: BINARY[extension], text: false };
  return null;
}

/** The files of a pack's folder: { path: Buffer }, the manifest among them. */
export function readPackFolder(folder) {
  const files = {};
  const walk = (dir, prefix) => {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const name = prefix + item.name;
      if (item.isDirectory()) walk(path.join(dir, item.name), `${name}/`);
      else if (item.isFile()) files[name] = readFileSync(path.join(dir, item.name));
    }
  };
  walk(folder, "");
  return files;
}

const SPACE = "[ \\t\\r\\n\\f]";
const ATTRIBUTES = `((?:${SPACE}[^>]*)?)`;
const SCRIPT = new RegExp(`<[sS][cC][rR][iI][pP][tT]${ATTRIBUTES}>${SPACE}*</[sS][cC][rR][iI][pP][tT]${SPACE}*>`, "g");
const LINK = new RegExp(`<[lL][iI][nN][kK]${ATTRIBUTES}>`, "g");
const HEAD = new RegExp(`<[hH][eE][aA][dD]${ATTRIBUTES}>`);
const quotedValue = (name) => `${SPACE}${name}${SPACE}*=${SPACE}*(?:"([^"]*)"|'([^']*)')`;
const SRC = new RegExp(quotedValue("[sS][rR][cC]"));
const SRC_ALL = new RegExp(quotedValue("[sS][rR][cC]"), "g");
const HREF = new RegExp(quotedValue("[hH][rR][eE][fF]"));
const STYLESHEET = "[sS][tT][yY][lL][eE][sS][hH][eE][eE][tT]";
const REL = new RegExp(`${SPACE}[rR][eE][lL]${SPACE}*=${SPACE}*(?:"${STYLESHEET}"|'${STYLESHEET}')`);

/**
 * The document of a pack: `files` as readPackFolder gives them. Throws an
 * Error that says what is wrong with the pack where the server would refuse it
 * for the same reason.
 */
export function assemble(files) {
  if (!files["manifest.json"]) throw new Error("manifest.json: is missing");
  const manifest = JSON.parse(files["manifest.json"].toString("utf8"));
  const entry = manifest.entry ?? "index.html";
  if (!files[entry]) throw new Error(`${entry}: the entry page is not in the pack`);
  const helper = () => readFileSync(path.join(HERE, "silo-vis.js"));
  const inlined = new Set([entry]);

  let html = files[entry].toString("utf8");
  html = html.replace(SCRIPT, (element, attrs) => {
    const src = SRC.exec(attrs);
    if (!src) return element;
    const name = src[1] || src[2] || "";
    const content = files[name] ?? (name === "silo-vis.js" ? helper() : null);
    if (!content) throw new Error(`${entry}: names the script "${name}", which is not a file of the pack`);
    if (!name.endsWith(".js")) throw new Error(`${entry}: names "${name}" as a script, which is not a .js file`);
    inlined.add(name);
    const text = content.toString("utf8").replace(/<\/([sS][cC][rR][iI][pP][tT])/g, "<\\/$1").replaceAll("<!--", "<\\!--");
    return `<script${attrs.replace(SRC_ALL, "")}>\n${text}\n</script>`;
  });
  html = html.replace(LINK, (element, attrs) => {
    if (!REL.test(attrs)) return element;
    const href = HREF.exec(attrs);
    if (!href) throw new Error(`${entry}: has a stylesheet link without an href`);
    const name = href[1] || href[2] || "";
    const content = files[name];
    if (!content) throw new Error(`${entry}: names the stylesheet "${name}", which is not a file of the pack`);
    if (!name.endsWith(".css")) throw new Error(`${entry}: names "${name}" as a stylesheet, which is not a .css file`);
    inlined.add(name);
    return `<style>\n${content.toString("utf8").replace(/<\/([sS][tT][yY][lL][eE])/g, "<\\/$1")}\n</style>`;
  });

  const carried = [];
  const names = Object.keys(files).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  for (const name of names) {
    if (name === "manifest.json" || inlined.has(name)) continue;
    const kind = typeOf(name);
    if (!kind) throw new Error(`${name}: is not a kind of file a pack may have`);
    const file = { path: name, type: kind.media };
    if (kind.text) {
      if (files[name].length) file.text = files[name].toString("utf8");
    } else if (files[name].length) file.base64 = files[name].toString("base64");
    carried.push(file);
  }
  // As Go's encoding/json writes it: nothing in a file can end the element.
  const data = JSON.stringify(carried).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  const head = HEAD.exec(html);
  if (!head) throw new Error(`${entry}: has no <head> element`);
  const at = head.index + head[0].length;
  const document = `${html.slice(0, at)}\n<script type="application/json" id="silo-vis-files">${data}</script>${html.slice(at)}`;
  // Refused as the server refuses it at upload, with its words.
  const bytes = Buffer.byteLength(document);
  if (bytes > MAX_DOCUMENT_BYTES) {
    throw new Error(`archive: builds to a document of ${bytes} bytes, more than ${MAX_DOCUMENT_BYTES}: a file's text is carried with each <, > and & as six bytes`);
  }
  return { manifest, document };
}
