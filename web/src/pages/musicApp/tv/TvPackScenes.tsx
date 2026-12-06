import { useEffect, useState } from "react";
import { ChevronsRight } from "lucide-react";

import { useT } from "@/i18n";
import { useVisualizerPackScene, visualizerPackSceneCommand } from "@/lib/music/visualizerPacks";

// What the ambient view shows for a visualizer pack that has scenes of its
// own: the scene's name, and the button that goes to the next one.

/** How long a scene's name stays over the picture: the Milkdrop scenes' time (MusicTvStage.tsx). */
const SCENE_NAME_MS = 4000;

/** A visualizer pack's scene, named for a few seconds each time it changes. */
export function TvPackSceneName() {
  const scene = useVisualizerPackScene();
  const name = scene?.name ?? null;
  const [over, setOver] = useState<string | null>(name);
  useEffect(() => {
    if (name === over) return;
    const timer = window.setTimeout(() => setOver(name), SCENE_NAME_MS);
    return () => window.clearTimeout(timer);
  }, [name, over]);
  if (name === null || name === over) return null;
  return (
    <p key={name} role="status" className="tv-scene-name" dir="auto">
      {name}
    </p>
  );
}

/** Next scene, for a visualizer pack that has scenes of its own. */
export function TvPackSceneButton() {
  const t = useT();
  const scene = useVisualizerPackScene();
  if (!scene?.canNext) return null;
  return (
    <div className="tv-ambient-scenes">
      <button
        type="button"
        className="tv-button"
        onClick={() => visualizerPackSceneCommand("next")}
      >
        <ChevronsRight aria-hidden="true" />
        {t("web.music.tv.nextScene")}
      </button>
    </div>
  );
}
