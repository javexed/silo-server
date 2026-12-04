/** An audio element in a browser that can hand out its sound as a stream. */
export type CapturingAudio = HTMLAudioElement & { captureStream?: () => MediaStream };

/** Whether this browser can listen in on an audio element without taking its sound. */
export function canVisualizeAudio(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.AudioContext === "function" &&
    typeof (HTMLMediaElement.prototype as CapturingAudio).captureStream === "function"
  );
}
