/// <reference types="vite/client" />

/** The web bundle version (web/package.json), injected by vite.config.ts. */
declare const __SILO_WEB_VERSION__: string | undefined;

declare module "foliate-js/view.js";
declare module "foliate-js/epubcfi.js";
declare module "foliate-js/comic-book.js";
declare module "foliate-js/fb2.js";
declare module "foliate-js/epub.js";
declare module "foliate-js/pdf.js";
declare module "foliate-js/mobi.js";
declare module "foliate-js/vendor/fflate.js";

// A Milkdrop preset of the butterchurn-presets package, as its JSON: the
// Milkdrop visualizer pack's (visualizerPacks/milkdrop/presets.ts).
declare module "butterchurn-presets/presets/converted/*" {
  const preset: object;
  export default preset;
}

declare module "butterchurn" {
  export interface ButterchurnVisualizer {
    connectAudio(node: AudioNode): void;
    disconnectAudio(node: AudioNode): void;
    loadPreset(preset: object, blendSeconds?: number): void;
    setRendererSize(width: number, height: number): void;
    /** The grid a preset's per-vertex equations are worked out on: 48 by 36 unless set. */
    setInternalMeshSize(width: number, height: number): void;
    /** A frame; with `audioLevels` the sound is the samples given, not the analysers'. */
    render(options?: {
      audioLevels?: {
        timeByteArray: Uint8Array;
        timeByteArrayL: Uint8Array;
        timeByteArrayR: Uint8Array;
      };
    }): void;
  }
  const butterchurn: {
    createVisualizer(
      context: BaseAudioContext,
      canvas: HTMLCanvasElement,
      options?: {
        width?: number;
        height?: number;
        meshWidth?: number;
        meshHeight?: number;
        pixelRatio?: number;
        textureRatio?: number;
      },
    ): ButterchurnVisualizer;
  };
  export default butterchurn;
}
