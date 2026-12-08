import { useEffect, useRef, useState } from "react";

import { Switch } from "@/components/ui/switch";
import { useT } from "@/i18n";
import type { VisualizerPackSetting, VisualizerPackValue } from "@/lib/music/visualizerPacks";

// The settings of the visualizer pack a controlled screen draws, on the
// phone: one control for each, labelled as the pack labels it. The screen
// checks every value against the pack's manifest; these controls only
// offer what the manifest allows.

/** A number dragged along is sent at most this often, and once more where it rests. */
const SEND_EVERY_MS = 150;

export interface RemotePackSettingsProps {
  settings: readonly VisualizerPackSetting[];
  values: Record<string, VisualizerPackValue>;
  onChange: (key: string, value: VisualizerPackValue) => void;
  onReset: () => void;
}

function RemoteNumber({
  setting,
  value,
  onChange,
}: {
  setting: VisualizerPackSetting;
  value: number;
  onChange: (value: number) => void;
}) {
  // While it is dragged, the slider shows where it is, not what the screen said last.
  const [draft, setDraft] = useState<number | null>(null);
  const timer = useRef<number | null>(null);
  const pending = useRef<number | null>(null);
  const send = useRef(onChange);
  useEffect(() => {
    send.current = onChange;
  });
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );
  const flush = () => {
    timer.current = null;
    if (pending.current === null) return;
    send.current(pending.current);
    pending.current = null;
    timer.current = window.setTimeout(flush, SEND_EVERY_MS);
  };
  const shown = draft ?? value;
  return (
    <label className="grid gap-1.5">
      <span className="flex items-center justify-between gap-3 text-sm">
        <span dir="auto" className="truncate">
          {setting.label}
        </span>
        <span className="text-foreground/70 tabular-nums">
          {Number.parseFloat(shown.toPrecision(6))}
        </span>
      </span>
      <input
        type="range"
        className="accent-primary w-full"
        min={setting.min}
        max={setting.max}
        step={setting.step ?? "any"}
        value={shown}
        data-setting={setting.key}
        onChange={(event) => {
          const next = Number(event.target.value);
          setDraft(next);
          pending.current = next;
          if (timer.current === null) flush();
        }}
        onBlur={() => setDraft(null)}
        onPointerUp={() => setDraft(null)}
      />
    </label>
  );
}

export function RemotePackSettings({
  settings,
  values,
  onChange,
  onReset,
}: RemotePackSettingsProps) {
  const t = useT();
  const changed = settings.some((setting) => values[setting.key] !== setting.default);
  return (
    <div className="bg-foreground/10 grid w-full gap-3 rounded-2xl p-4">
      {settings.map((setting) => {
        const value = values[setting.key] ?? setting.default;
        if (setting.type === "number") {
          return (
            <RemoteNumber
              key={setting.key}
              setting={setting}
              value={Number(value)}
              onChange={(next) => onChange(setting.key, next)}
            />
          );
        }
        if (setting.type === "boolean") {
          return (
            <label key={setting.key} className="flex items-center justify-between gap-3 text-sm">
              <span dir="auto" className="truncate">
                {setting.label}
              </span>
              <Switch
                checked={value === true}
                data-setting={setting.key}
                onCheckedChange={(on) => onChange(setting.key, on)}
              />
            </label>
          );
        }
        return (
          <label key={setting.key} className="flex items-center justify-between gap-3 text-sm">
            <span dir="auto" className="truncate">
              {setting.label}
            </span>
            <select
              className="bg-background border-input min-h-9 rounded-md border px-2"
              value={String(value)}
              data-setting={setting.key}
              onChange={(event) => onChange(setting.key, event.target.value)}
            >
              {(setting.options ?? []).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        );
      })}
      {changed && (
        <button
          type="button"
          onClick={onReset}
          className="text-foreground/80 hover:text-foreground justify-self-end text-sm font-semibold"
        >
          {t("web.music.tv.packSettingsReset")}
        </button>
      )}
    </div>
  );
}
