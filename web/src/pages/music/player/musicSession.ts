import { t } from "@/i18n";
import { randomUUID } from "@/lib/uuid";
import {
  detectBandwidthEstimateKbpsV3,
  type buildClientCapabilitiesV3,
  type buildClientPlaybackContextV3,
} from "@/player/client-context-v3";
import type { PlayerConfig } from "@/player/context/PlayerConfigContext";
import { replanV2 } from "@/player/lifecycle-v2";
import { describePlanTerminal } from "@/player/playback-errors";
import { buildReplanRequestV3, buildStartRequestV3 } from "@/player/playback-session-wire-v3";
import { QUALITY_ORIGINAL_V3, type FailureV3, type PlanV3 } from "@/player/protocol-v3";
import { reportSessionRouteEventV2 } from "@/player/route-events-v2";
import { buildRouteEventV3 } from "@/player/route-events-v3";
import { startPlaybackV2 } from "@/player/start-v2";
import { buildPlayerStreamUrl } from "@/player/stream-url";

/** What the browser can play and where it runs, as every start and replan states it. */
export interface MusicSessionClient {
  clientCapabilities: ReturnType<typeof buildClientCapabilitiesV3>;
  clientPlaybackContext: ReturnType<typeof buildClientPlaybackContextV3>;
}

/** One started playback session: one play of one track. */
export interface TrackSession {
  fileId: number;
  sessionId: string;
  plan: PlanV3;
  playbackAttemptId: string;
  planAttemptId: string;
  streamUrl: string;
}

/** A session started ahead of its track, or null once the start was refused. */
export interface PreparedSession {
  fileId: number;
  startedAt: number;
  session: Promise<TrackSession | null>;
  /** The session once its start has answered. */
  started?: TrackSession;
}

/** The server answered a start or a recovery with no way to play the track. */
export class StartRefused extends Error {
  constructor(
    readonly title: string,
    message: string,
  ) {
    super(message);
  }
}

function streamUrl(config: PlayerConfig, plan: PlanV3): string {
  return buildPlayerStreamUrl(config.apiBaseUrl, plan.stream.url, config.getAccessToken());
}

/**
 * Starts a playback session for one track's file. The session keeps no resume
 * position (`progress_persistence: "client"`): a track has none to keep, and
 * it must not appear in Continue Listening.
 */
export async function startTrackSession(
  config: PlayerConfig,
  client: MusicSessionClient,
  fileId: number,
  position: number,
): Promise<TrackSession> {
  const profileId = config.getProfileId();
  if (!profileId) throw new Error(t("web.music.player.noActiveProfile"));
  const playbackAttemptId = randomUUID();
  const estimate = detectBandwidthEstimateKbpsV3();
  const decision = await startPlaybackV2(
    config,
    buildStartRequestV3({
      fileId,
      profileId,
      playbackAttemptId,
      // A track has one rung; asking for another would only invite the
      // planner to consider a ladder that does not exist.
      qualityPreference: QUALITY_ORIGINAL_V3,
      position,
      forceStartPosition: true,
      progressPersistence: "client",
      bandwidthEstimateKbps: estimate ?? null,
      bandwidthEstimateSource: estimate === undefined ? undefined : "probe",
      ...client,
    }),
  );
  const plan = decision.playback_plan;
  const sessionId = plan?.session_id ?? decision.session_id;
  if (!plan || !sessionId) {
    if (decision.terminal) {
      const terminal = describePlanTerminal(decision.terminal);
      throw new StartRefused(terminal.title, terminal.message);
    }
    throw new StartRefused(
      t("web.music.player.playbackUnavailable"),
      t("web.music.player.startUnavailable"),
    );
  }
  const planAttemptId = randomUUID();
  void reportSessionRouteEventV2(
    config,
    sessionId,
    buildRouteEventV3({
      event: "plan_selected",
      playbackAttemptId,
      sessionId,
      planId: plan.plan_id,
      planAttemptId,
      planAttemptKey: plan.plan_attempt_key,
    }),
  );
  return {
    fileId,
    sessionId,
    plan,
    playbackAttemptId,
    planAttemptId,
    streamUrl: streamUrl(config, plan),
  };
}

/**
 * Asks the server for another way to play a session whose stream failed, and
 * returns the session on its new plan. Throws StartRefused when the server
 * has none.
 */
export async function recoverTrackSession(
  config: PlayerConfig,
  client: MusicSessionClient,
  current: TrackSession,
  attempt: {
    failure: FailureV3;
    positionSeconds: number;
    attemptedPlanKeys: string[];
    attemptCount: number;
  },
): Promise<TrackSession> {
  const { plan, sessionId, playbackAttemptId, planAttemptId } = current;
  const { failure } = attempt;
  const failedPlan = {
    playbackAttemptId,
    sessionId,
    planId: plan.plan_id,
    planAttemptId,
    planAttemptKey: plan.plan_attempt_key,
  };
  void reportSessionRouteEventV2(
    config,
    sessionId,
    buildRouteEventV3({
      ...failedPlan,
      event: "plan_failed",
      failureClassification: failure.classification,
      ...(failure.message ? { diagnostics: { message: failure.message } } : {}),
    }),
  );

  const decision = await replanV2(
    config,
    sessionId,
    buildReplanRequestV3({
      operation: "failure_recovery",
      positionSeconds: attempt.positionSeconds,
      failure,
      plan,
      playbackAttemptId,
      replanRequestId: randomUUID(),
      planAttemptId,
      qualityPreference: QUALITY_ORIGINAL_V3,
      attemptedPlanKeys: attempt.attemptedPlanKeys,
      attemptCount: attempt.attemptCount,
      ...client,
    }),
  );

  const nextPlan = decision.playback_plan;
  if (!nextPlan) {
    void reportSessionRouteEventV2(
      config,
      sessionId,
      buildRouteEventV3({
        ...failedPlan,
        event: "terminal",
        ...(decision.terminal ? { fallbackReason: decision.terminal.reason } : {}),
      }),
    );
    if (decision.terminal) {
      const terminal = describePlanTerminal(decision.terminal);
      throw new StartRefused(terminal.title, terminal.message);
    }
    throw new StartRefused(
      t("web.music.player.playbackUnavailable"),
      t("web.music.player.recoveryUnavailable"),
    );
  }

  const nextPlanAttemptId = randomUUID();
  void reportSessionRouteEventV2(
    config,
    sessionId,
    buildRouteEventV3({
      event: "plan_selected",
      playbackAttemptId,
      sessionId,
      planId: nextPlan.plan_id,
      planAttemptId: nextPlanAttemptId,
      planAttemptKey: nextPlan.plan_attempt_key,
    }),
  );
  return {
    ...current,
    plan: nextPlan,
    planAttemptId: nextPlanAttemptId,
    streamUrl: streamUrl(config, nextPlan),
  };
}
