// Builds the visualizer packs that ship with the server from their sources in
// src/visualizerPacks/ into internal/visualizerpacks/builtin/, which the Go
// binary embeds (docs/architecture/music-visualizer-packs.md, "The packs
// that ship"). A source folder with a manifest.json is a pack: its main.ts
// and everything it imports are bundled with Vite into one classic script,
// <id>.js, which its index.html names; its other files that are not
// TypeScript are copied as they are. A pack's page loads the helper of the
// author's kit (silo-vis.js) itself, as any pack's does.
//
//   node scripts/build-visualizer-packs.mjs            write the built packs
//   node scripts/build-visualizer-packs.mjs --check    fail when they are stale
//   node scripts/build-visualizer-packs.mjs --out-dir <dir>
//
// The output is the same bytes for the same sources and the same pinned
// packages: `make verify-visualizer-packs` holds the committed packs to it.
// Packs in builtin/ without a source folder here (Bars, Ferrofluid, Spectral
// Range, Pool, Physarum) are written by hand and left alone.
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "vite";

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCES = path.join(WEB, "src/visualizerPacks");
const BUILTIN = path.resolve(WEB, "../internal/visualizerpacks/builtin");

const args = process.argv.slice(2);
const check = args.includes("--check");
const outAt = args.indexOf("--out-dir");
const out = outAt >= 0 ? path.resolve(args[outAt + 1] ?? "") : BUILTIN;

/** The pack folders: those with a manifest. */
async function packFolders() {
  const entries = await readdir(SOURCES, { withFileTypes: true });
  return entries
    .filter(
      (entry) => entry.isDirectory() && existsSync(path.join(SOURCES, entry.name, "manifest.json")),
    )
    .map((entry) => entry.name)
    .sort();
}

/** The script of a pack: main.ts and what it imports, as one classic script. */
async function bundle(id, name) {
  const built = await build({
    configFile: false,
    root: WEB,
    logLevel: "warn",
    publicDir: false,
    resolve: { alias: { "@": path.join(WEB, "src") } },
    // Packages that look for it are told this is a build for use.
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      write: false,
      emptyOutDir: false,
      copyPublicDir: false,
      reportCompressedSize: false,
      minify: "esbuild",
      target: "es2020",
      lib: {
        entry: path.join(SOURCES, id, "main.ts"),
        formats: ["iife"],
        name: "siloVisualizerPack",
        fileName: () => `${id}.js`,
      },
    },
  });
  const outputs = (Array.isArray(built) ? built : [built]).flatMap((result) => result.output);
  const chunks = outputs.filter((output) => output.type === "chunk");
  if (chunks.length !== 1 || outputs.length !== 1) {
    throw new Error(
      `${id}: the build made ${outputs.map((output) => output.fileName).join(", ")}, not one script`,
    );
  }
  return `/* ${name}: built from web/src/visualizerPacks/${id} by web/scripts/build-visualizer-packs.mjs. Do not edit; run make visualizer-packs. */\n${chunks[0].code}`;
}

/** Every file of a built pack, by its path in the pack. */
async function builtPack(id) {
  const folder = path.join(SOURCES, id);
  const manifest = JSON.parse(await readFile(path.join(folder, "manifest.json"), "utf8"));
  if (manifest.id !== id)
    throw new Error(`${id}: manifest.id is ${manifest.id}, not the folder's name`);
  const files = new Map();
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (!entry.isFile() || entry.name.endsWith(".ts")) continue;
    files.set(entry.name, await readFile(path.join(folder, entry.name)));
  }
  files.set(`${id}.js`, Buffer.from(await bundle(id, manifest.name)));
  return files;
}

const stale = [];
for (const id of await packFolders()) {
  const files = await builtPack(id);
  const target = path.join(out, id);
  if (check) {
    const there = existsSync(target) ? (await readdir(target)).sort() : [];
    const wanted = [...files.keys()].sort();
    if (there.join("\n") !== wanted.join("\n"))
      stale.push(`${id}: files ${there.join(", ") || "none"}, should be ${wanted.join(", ")}`);
    for (const [name, content] of files) {
      const file = path.join(target, name);
      if (existsSync(file) && !(await readFile(file)).equals(content)) stale.push(`${id}/${name}`);
    }
    continue;
  }
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  for (const [name, content] of files) await writeFile(path.join(target, name), content);
  console.log(
    `${id}: ${[...files].map(([name, content]) => `${name} ${content.length}`).join(", ")}`,
  );
}
if (stale.length > 0) {
  console.error(
    `The built visualizer packs in internal/visualizerpacks/builtin are stale; run make visualizer-packs:\n  ${stale.join("\n  ")}`,
  );
  process.exit(1);
}
if (check) console.log("internal/visualizerpacks/builtin is current");
