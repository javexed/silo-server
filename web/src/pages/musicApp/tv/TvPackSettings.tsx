import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { SlidersHorizontal } from "lucide-react";

import { useT } from "@/i18n";
import {
  resetMusicTvPackSettings,
  setMusicTvPackSetting,
  useMusicTvSettings,
} from "@/lib/music/tvSettings";
import {
  adjustablePackSettings,
  keptPackSettings,
  packOfStyle,
  packSettingsOfStyle,
  useListedVisualizerPacks,
  type VisualizerPackSetting,
  type VisualizerPackValue,
} from "@/lib/music/visualizerPacks";

// The settings of the visualizer pack the ambient view draws, as its
// manifest declares them, set on this screen: a button in the corner over
// the rows, beside Graphics, and under it while it is open one control for
// each setting. The labels are the pack's own, in its own language. A pack
// without settings a viewer may change has no button.

/** A number setting without a step of its own moves by a twentieth of its range. */
const STEPS_WITHOUT_STEP = 20;

function TvPackNumber({
  setting,
  value,
  onChange,
}: {
  setting: VisualizerPackSetting;
  value: number;
  onChange: (value: number) => void;
}) {
  const min = setting.min ?? 0;
  const max = setting.max ?? 1;
  const step = setting.step ?? (max - min) / STEPS_WITHOUT_STEP;
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowLeft") onChange(value - step);
    else if (event.key === "ArrowRight") onChange(value + step);
    else return;
    event.preventDefault();
  };
  // A pointer, as of a laptop that feeds the television, sets it where it presses.
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return;
    const along = (event.clientX - box.left) / box.width;
    const share = getComputedStyle(event.currentTarget).direction === "rtl" ? 1 - along : along;
    onChange(min + Math.min(1, Math.max(0, share)) * (max - min));
  };
  const shown = Number.parseFloat(value.toPrecision(6));
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={setting.label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={shown}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      className="tv-pack-slider"
      data-setting={setting.key}
    >
      <span className="tv-pack-setting-row">
        <span dir="auto" className="tv-truncate">
          {setting.label}
        </span>
        <span className="tv-pack-setting-value">{shown}</span>
      </span>
      <span aria-hidden="true" className="tv-seek-rail">
        <span
          className="tv-seek-fill"
          style={{ width: `${max > min ? ((value - min) / (max - min)) * 100 : 0}%` }}
        />
      </span>
    </div>
  );
}

function TvPackSetting({
  setting,
  value,
  onChange,
}: {
  setting: VisualizerPackSetting;
  value: VisualizerPackValue;
  onChange: (value: VisualizerPackValue) => void;
}) {
  if (setting.type === "number") {
    return <TvPackNumber setting={setting} value={Number(value)} onChange={onChange} />;
  }
  if (setting.type === "boolean") {
    return (
      <button
        type="button"
        className="tv-button"
        aria-pressed={value === true}
        data-setting={setting.key}
        onClick={() => onChange(value !== true)}
      >
        <span dir="auto">{setting.label}</span>
      </button>
    );
  }
  // A select goes through its options, as the Style button goes through the styles.
  const options = setting.options ?? [];
  const at = options.findIndex((option) => option.value === value);
  return (
    <button
      type="button"
      className="tv-button tv-pack-setting-row"
      data-setting={setting.key}
      onClick={() => {
        const next = options[(at + 1) % options.length];
        if (next) onChange(next.value);
      }}
    >
      <span dir="auto">{setting.label}</span>
      <span dir="auto" className="tv-pack-setting-value">
        {options[at]?.label ?? ""}
      </span>
    </button>
  );
}

/** The drawn pack's settings, for the style `style` it draws. Nothing for a pack without any to change. */
export function TvPackSettings({ style }: { style: string }) {
  const t = useT();
  // The list of packs may bring a pack, or a version of it with other settings.
  useListedVisualizerPacks();
  const { packSettings } = useMusicTvSettings();
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const pack = packOfStyle(style);
  const settings = pack ? adjustablePackSettings(pack) : [];
  if (!pack || settings.length === 0) return null;
  const kept = packSettings[pack.id];
  const values = packSettingsOfStyle(pack, style, kept);
  const changed = Object.keys(keptPackSettings(pack, kept)).length > 0;
  return (
    <div
      className="tv-ambient-pack-settings"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={toggleRef}
        type="button"
        className="tv-button tv-button-round"
        aria-label={t("web.music.tv.packSettings")}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <SlidersHorizontal aria-hidden="true" />
      </button>
      {open && (
        <div role="group" aria-label={pack.name} className="tv-pack-settings">
          {settings.map((setting) => (
            <TvPackSetting
              key={setting.key}
              setting={setting}
              value={values[setting.key] ?? setting.default}
              onChange={(value) => setMusicTvPackSetting(pack, setting.key, value)}
            />
          ))}
          {changed && (
            <button
              type="button"
              className="tv-button"
              onClick={() => {
                // The button goes away with what it reset: the focus goes back to the toggle.
                toggleRef.current?.focus();
                resetMusicTvPackSettings(pack.id);
              }}
            >
              {t("web.music.tv.packSettingsReset")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
