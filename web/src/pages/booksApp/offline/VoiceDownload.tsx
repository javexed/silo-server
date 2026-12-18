import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AudioLines, CircleCheck, LoaderCircle } from "lucide-react";

import { v2 } from "@/api/v2/request";
import { useAuth } from "@/hooks/useAuth";
import { appIntl, useT } from "@/i18n";
import { formatFileSize } from "@/lib/mediaFormat";
import { cn } from "@/lib/utils";
import { packComplete, removeVoice, startVoicePack, useVoicePack } from "./voicePack";
import { planVoice, type VoicePlan as Plan } from "./voicePlan";

function listening(minutes: number): string {
  const intl = appIntl();
  return minutes >= 60
    ? intl.formatNumber(minutes / 60, {
        style: "unit",
        unit: "hour",
        unitDisplay: "long",
        maximumFractionDigits: 1,
      })
    : intl.formatNumber(minutes, { style: "unit", unit: "minute", unitDisplay: "long" });
}

const linkClass = "text-primary min-h-11 px-1 font-medium";

/**
 * Under a downloaded book: keeps the book's voice on this device too, said
 * by the server ahead of time, so it can be listened to with no connection.
 * Centred under the book page's Download; at the start in the Downloaded list.
 */
export default function VoiceDownload({
  contentId,
  align = "center",
}: {
  contentId: string;
  align?: "center" | "start";
}) {
  const t = useT();
  const { user } = useAuth();
  const pack = useVoicePack(contentId);
  const voices = useQuery({
    queryKey: ["books", "voices"],
    queryFn: ({ signal }) => v2("GET /api/v2/ebooks/voices", { signal }),
    enabled: navigator.onLine,
    staleTime: 10 * 60_000,
    retry: false,
  });
  const [step, setStep] = useState<"idle" | "measuring" | "starting" | "failed">("idle");
  const [plan, setPlan] = useState<Plan | null>(null);

  if (pack === undefined) return null;
  const row = cn(
    "flex min-h-11 flex-wrap items-center gap-x-3 text-sm",
    align === "center" ? "justify-center" : "justify-start",
  );

  if (pack) {
    const complete = packComplete(pack);
    const percent = appIntl().formatNumber(pack.kept / Math.max(1, pack.texts.length), {
      style: "percent",
    });
    return (
      <div className={row}>
        <span className="text-muted-foreground flex items-center gap-1.5">
          {complete ? (
            <CircleCheck aria-hidden="true" className="text-primary size-4" />
          ) : (
            <AudioLines aria-hidden="true" className="size-4" />
          )}
          {complete
            ? t("web.books.app.offline.voice.downloaded", { size: formatFileSize(pack.bytes) })
            : pack.state === "waiting"
              ? t("web.books.app.offline.voice.waiting", { percent })
              : t("web.books.app.offline.voice.preparing", { percent })}
        </span>
        <button type="button" onClick={() => void removeVoice(contentId)} className={linkClass}>
          {t("web.books.app.offline.voice.remove")}
        </button>
      </div>
    );
  }

  const offered = voices.data?.available ? voices.data : null;
  if (!offered || !navigator.onLine || !user?.download_allowed) return null;

  const measure = async () => {
    setStep("measuring");
    try {
      setPlan(await planVoice(contentId, offered));
      setStep("idle");
    } catch {
      setStep("failed");
    }
  };
  const start = async (chosen: Plan) => {
    setStep("starting");
    try {
      await startVoicePack({ contentId, ...chosen });
      setPlan(null);
      setStep("idle");
    } catch {
      setStep("failed");
    }
  };

  if (plan) {
    return (
      <div className={row}>
        <span className="text-muted-foreground">
          {t("web.books.app.offline.voice.estimate", {
            duration: listening(plan.minutes),
            size: formatFileSize(plan.bytes),
          })}
        </span>
        <button
          type="button"
          disabled={step === "starting"}
          onClick={() => void start(plan)}
          className={linkClass}
        >
          {t("web.books.app.offline.voice.start")}
        </button>
        <button type="button" onClick={() => setPlan(null)} className={linkClass}>
          {t("common.cancel")}
        </button>
      </div>
    );
  }

  return (
    <div
      className={cn("grid", align === "center" ? "justify-items-center" : "justify-items-start")}
    >
      <button
        type="button"
        disabled={step === "measuring"}
        onClick={() => void measure()}
        className={`${linkClass} flex items-center gap-1.5 text-sm`}
      >
        {step === "measuring" ? (
          <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
        ) : (
          <AudioLines aria-hidden="true" className="size-4" />
        )}
        {t("web.books.app.offline.voice.download")}
      </button>
      {step === "failed" && (
        <p
          role="alert"
          className={cn("text-destructive text-sm", align === "center" && "text-center")}
        >
          {t("web.books.app.offline.voice.failed")}
        </p>
      )}
    </div>
  );
}
