// @vitest-environment node

// TODO: this file loads vite.config.ts, whose @tailwindcss/vite import calls
// node:module register at load time, which Vitest does not allow in VM
// contexts, so it runs on the threads pool (THREADS_TESTS in vite.config.ts).
// Make it VM-safe and drop it from that list.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import type { Rollup } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  brotliQualityForAsset,
  catalogParts,
  milkdropPresetModule,
  precompressStaticAssets,
} from "./vite.config";

/**
 * The Go frontend handler (internal/server/frontend.go) serves an /assets/
 * file's .br or .gz sidecar when the client accepts it, so any asset type this
 * plugin skips ships uncompressed.
 */
describe("precompressStaticAssets", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "silo-precompress-"));
    mkdirSync(path.join(dir, "assets"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  async function writeBundle(files: Record<string, Buffer>) {
    for (const [fileName, bytes] of Object.entries(files)) {
      writeFileSync(path.join(dir, fileName), bytes);
    }
    const hook = precompressStaticAssets().writeBundle;
    if (typeof hook !== "function") throw new Error("writeBundle is not a plain hook");
    const bundle = Object.fromEntries(
      Object.keys(files).map((fileName) => [fileName, { fileName }]),
    );
    await hook.call(
      {} as Rollup.PluginContext,
      { dir } as Rollup.NormalizedOutputOptions,
      bundle as unknown as Rollup.OutputBundle,
    );
  }

  const compressible = Buffer.from("(module (func $render))\n".repeat(200));

  it("writes brotli and gzip sidecars for js, css, and wasm", async () => {
    const names = ["assets/app.js", "assets/app.css", "assets/jassub-worker-modern.wasm"];
    await writeBundle(Object.fromEntries(names.map((name) => [name, compressible])));

    for (const name of names) {
      const file = path.join(dir, name);
      expect(brotliDecompressSync(readFileSync(`${file}.br`)), `${name}.br`).toEqual(compressible);
      expect(gunzipSync(readFileSync(`${file}.gz`)), `${name}.gz`).toEqual(compressible);
    }
  });

  it("skips already-compressed fonts and files under the size floor", async () => {
    const files = {
      "assets/font.woff": compressible,
      "assets/font.woff2": compressible,
      "assets/tiny.wasm": compressible.subarray(0, 512),
    };
    await writeBundle(files);

    for (const name of Object.keys(files)) {
      expect(existsSync(path.join(dir, `${name}.br`)), `${name}.br`).toBe(false);
      expect(existsSync(path.join(dir, `${name}.gz`)), `${name}.gz`).toBe(false);
    }
  });

  it("uses quality 11 for eager chunks, css, wasm, and small js, and quality 6 for large lazy js", () => {
    const large = 1024 * 1024;
    expect(brotliQualityForAsset("assets/index-Abc123.js", large)).toBe(11);
    expect(brotliQualityForAsset("assets/vendor-react-Abc123.js", large)).toBe(11);
    expect(brotliQualityForAsset("assets/jassub-worker-modern.wasm", large * 2)).toBe(11);
    expect(brotliQualityForAsset("assets/index-Abc123.css", large)).toBe(11);
    expect(brotliQualityForAsset("assets/small-Abc123.js", 64 * 1024)).toBe(11);
    expect(brotliQualityForAsset("assets/ar-CqUlOaGF.js", large)).toBe(6);
  });
});

/** Admin text must stay out of the launch bundle, and no message may fall in neither part. */
describe("catalogParts", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "silo-catalog-parts-"));
    mkdirSync(path.join(dir, "src", "locales"), { recursive: true });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  async function load(id: string): Promise<unknown> {
    const hook = catalogParts().load;
    if (typeof hook !== "function") throw new Error("load is not a plain hook");
    const context = { addWatchFile: () => {} } as unknown as Rollup.PluginContext;
    const code = await hook.call(context, id);
    return typeof code === "string" ? JSON.parse(code) : code;
  }

  it("splits web.admin.* messages from the rest", async () => {
    const file = path.join(dir, "src", "locales", "en.json");
    writeFileSync(
      file,
      JSON.stringify({ "common.save": [1], "web.admin.users.title": [2], "web.administer": [3] }),
    );
    expect(await load(`${file}?part=app`)).toEqual({ "common.save": [1], "web.administer": [3] });
    expect(await load(`${file}?part=admin`)).toEqual({ "web.admin.users.title": [2] });
    expect(await load(file)).toBeNull();
  });
});

describe("milkdropPresetModule", () => {
  it("writes a preset's equations out as the functions Butterchurn would compile", async () => {
    const source = milkdropPresetModule(
      JSON.stringify({
        baseVals: { decay: 0.98 },
        shapes: [
          { baseVals: { enabled: 1, sides: 4 }, init_eqs_str: "", frame_eqs_str: "a.x=a.q1;" },
          { baseVals: { enabled: 0 }, init_eqs_str: "a.off=1;", frame_eqs_str: "" },
        ],
        waves: [
          {
            baseVals: { enabled: 1 },
            init_eqs_str: "",
            frame_eqs_str: "",
            point_eqs_str: "a.y=a.sample;",
          },
          { baseVals: { enabled: 1 }, init_eqs_str: "", frame_eqs_str: "", point_eqs_str: "" },
        ],
        init_eqs_str: "a.q1=2;",
        frame_eqs_str: "a.zoom=a.q1*a.bass;",
        pixel_eqs_str: "",
        warp: "shader_body { ret = vec3(1.0); }",
      }),
    );
    expect(source.startsWith("export default ")).toBe(true);
    const dir = mkdtempSync(path.join(tmpdir(), "silo-milkdrop-"));
    writeFileSync(path.join(dir, "preset.mjs"), source);
    const { default: preset } = await import(pathToFileURL(path.join(dir, "preset.mjs")).href);
    rmSync(dir, { recursive: true, force: true });
    expect(preset.baseVals).toEqual({ decay: 0.98 });
    expect(preset.warp).toBe("shader_body { ret = vec3(1.0); }");
    expect(preset.init_eqs({})).toEqual({ q1: 2 });
    expect(preset.frame_eqs({ q1: 2, bass: 3 }).zoom).toBe(6);
    // Without per-pixel equations Butterchurn expects '', and no strings are left to compile.
    expect(preset.pixel_eqs).toBe("");
    expect(source).not.toContain("_eqs_str");
    expect(preset.shapes[0].frame_eqs({ q1: 5 }).x).toBe(5);
    expect(preset.shapes[0].init_eqs({ kept: 1 })).toEqual({ kept: 1 });
    expect(preset.shapes[1]).toEqual({ baseVals: { enabled: 0 } });
    expect(preset.waves[0].point_eqs({ sample: 0.5 }).y).toBe(0.5);
    expect(preset.waves[1].point_eqs).toBe("");
  });
});
