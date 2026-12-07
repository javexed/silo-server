import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronsRight, Eye, EyeOff } from "lucide-react";

import { useT } from "@/i18n";
import { setMusicTvSettings, useMusicTvSettings } from "@/lib/music/tvSettings";
import {
  hiddenScenesOfPack,
  useVisualizerPackScene,
  visualizerPackSceneCommand,
  withoutPackScenes,
} from "@/lib/music/visualizerPacks";

// What the ambient view shows for a visualizer pack that has scenes of its
// own, as Milkdrop does: the scene's name for a few seconds when the pack
// has it shown, and a row of buttons over the view's own: the hidden scenes
// back, this scene hidden, the next scene.

/** A scene's name has its place on the screen for this long. */
const SCENE_NAME_MS = 4000;

/** The name of the pack's scene, for a few seconds each time the pack has it shown. */
export function TvPackSceneName() {
  const scene = useVisualizerPackScene();
  const announced = scene?.announced ?? 0;
  // The showing whose name has had its time.
  const [over, setOver] = useState(announced);
  useEffect(() => {
    if (announced === over) return;
    const timer = window.setTimeout(() => setOver(announced), SCENE_NAME_MS);
    return () => window.clearTimeout(timer);
  }, [announced, over]);
  if (!scene || announced === 0 || announced === over) return null;
  return (
    <p key={announced} role="status" className="tv-scene-name" dir="auto">
      {scene.name}
    </p>
  );
}

/**
 * The pack's own buttons, in a row above the view's, held at its end, where
 * Next scene is. For a pack that hides scenes, Hide scene keeps its place
 * while hiding is not offered, and the hidden ones can be had back.
 */
export function TvPackSceneButtons() {
  const t = useT();
  const scene = useVisualizerPackScene();
  const { hiddenScenes } = useMusicTvSettings();
  const hideRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const hides = scene !== null && scene.canHide !== null;
  const canHide = scene?.canHide === true;
  // A button that goes away under the focus hands it to Next scene.
  useLayoutEffect(() => {
    if (!canHide && document.activeElement === hideRef.current) nextRef.current?.focus();
  }, [canHide]);
  if (!scene || (!scene.canNext && !hides)) return null;
  const hidden = hides ? hiddenScenesOfPack(scene.pack, hiddenScenes).length : 0;
  return (
    <div className="tv-ambient-scenes">
      {hidden > 0 && (
        <button
          type="button"
          className="tv-button"
          onClick={() => {
            nextRef.current?.focus();
            setMusicTvSettings({ hiddenScenes: withoutPackScenes(scene.pack, hiddenScenes) });
          }}
        >
          <Eye aria-hidden="true" />
          {t("web.music.tv.showHiddenScenes", { count: hidden })}
        </button>
      )}
      {hides && (
        <button
          ref={hideRef}
          type="button"
          className="tv-button"
          disabled={!canHide}
          aria-hidden={canHide ? undefined : true}
          data-absent={canHide ? undefined : ""}
          onClick={() => visualizerPackSceneCommand("hide")}
        >
          <EyeOff aria-hidden="true" />
          {t("web.music.tv.hideScene")}
        </button>
      )}
      {scene.canNext && (
        <button
          ref={nextRef}
          type="button"
          className="tv-button"
          onClick={() => visualizerPackSceneCommand("next")}
        >
          <ChevronsRight aria-hidden="true" />
          {t("web.music.tv.nextScene")}
        </button>
      )}
    </div>
  );
}
