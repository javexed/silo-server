import type { MusicTrack } from "@/lib/music/tracks";

export type MusicRepeat = "off" | "all" | "one";

/**
 * What a radio grows from: a track, an album, an artist, a genre or a set of
 * tracks. A queue started as
 * a radio keeps it, and is extended with similar tracks before it runs out.
 */
export type MusicRadioSeed =
  | { kind: "track"; trackId: string }
  | { kind: "album"; albumId: string }
  | { kind: "artist"; artistId: string }
  | { kind: "genre"; genre: string }
  /** A set of tracks, as a radio from the profile's liked songs has. */
  | { kind: "tracks"; trackIds: string[] };

/** What a queue was started from: the album, playlist or artist the player names. */
export interface MusicQueueSource {
  kind: "album" | "playlist" | "artist" | "liked" | "radio";
  title: string;
  /** The page of the album, playlist or artist. */
  href: string;
}

/**
 * The play queue. `tracks` stays in the order it was queued (album order);
 * `order` is the order tracks play in, as indexes into `tracks`: the same
 * order, or a shuffle of it. `position` indexes `order`.
 */
export interface MusicQueueState {
  tracks: MusicTrack[];
  order: number[];
  position: number;
  shuffle: boolean;
  repeat: MusicRepeat;
  /** Where the queue was started from; null for a lone track, as from a search. */
  source: MusicQueueSource | null;
  /** The seed of a queue started as a radio; null for any other queue. */
  radio: MusicRadioSeed | null;
  /**
   * The last track finished with repeat off, and nothing has been started
   * since: the player stands at the end of the queue.
   */
  ended: boolean;
  /**
   * Counts the times a track was started. Starting the track that is already
   * current (repeat one, the only track of a queue on repeat all, Play after
   * the queue ended) changes nothing else, so the player restarts on this.
   */
  startCount: number;
  /**
   * Set on a queue brought back from the last visit: the start it was brought
   * back at and the position in the track it stood at. The player stands
   * there, silent, until the listener plays.
   */
  restored?: { startCount: number; seconds: number };
}

/** A queue as it is kept between visits: what the listener would find again. */
export type MusicQueueSnapshot = Pick<
  MusicQueueState,
  "tracks" | "order" | "position" | "shuffle" | "repeat" | "source" | "radio"
>;

export type MusicQueueAction =
  /** Replace the queue and start at `startIndex`, an index into `tracks`. */
  | {
      type: "load";
      tracks: MusicTrack[];
      startIndex: number;
      shuffle: boolean;
      source?: MusicQueueSource;
      radio?: MusicRadioSeed;
      random?: () => number;
    }
  /**
   * Add `tracks` after the last track of the play order; the track playing
   * keeps playing. `autoplay` marks them as the player's own choice, which
   * leaves the queue's source as it is.
   */
  | { type: "append"; tracks: MusicTrack[]; autoplay?: boolean }
  /** Take the track at `position` in the play order off the queue; not the one playing. */
  | { type: "remove"; position: number }
  /** The current track finished playing. */
  | { type: "finished" }
  | { type: "next" }
  | { type: "previous" }
  /** Play the track at `position` in the play order. */
  | { type: "jump"; position: number }
  /** Start the current track again. */
  | { type: "restart" }
  | { type: "toggleShuffle"; random?: () => number }
  | { type: "cycleRepeat" }
  /** Bring back a kept queue, standing `seconds` into its track; only into an empty queue. */
  | { type: "restore"; queue: MusicQueueSnapshot; seconds: number }
  | { type: "clear" };

/** What the player's views need of the queue. */
export interface MusicQueueControls {
  state: MusicQueueState;
  hasNext: boolean;
  /** Play the track at `position` in the play order. */
  jump: (position: number) => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  /** Take the track at `position` in the play order off the queue. */
  remove: (position: number) => void;
}

export const EMPTY_MUSIC_QUEUE: MusicQueueState = {
  tracks: [],
  order: [],
  position: 0,
  shuffle: false,
  repeat: "off",
  source: null,
  radio: null,
  ended: false,
  startCount: 0,
};

const REPEAT_CYCLE: Record<MusicRepeat, MusicRepeat> = { off: "all", all: "one", one: "off" };

/** A shuffle of every index but `first`, which leads: the track playing keeps playing. */
function shuffledOrder(length: number, first: number, random: () => number): number[] {
  const rest = Array.from({ length }, (_, index) => index).filter((index) => index !== first);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [rest[i], rest[j]] = [rest[j]!, rest[i]!];
  }
  return [first, ...rest];
}

function identityOrder(length: number): number[] {
  return Array.from({ length }, (_, index) => index);
}

export function currentTrack(state: MusicQueueState): MusicTrack | null {
  const index = state.order[state.position];
  return index === undefined ? null : (state.tracks[index] ?? null);
}

/**
 * The position that plays once the current track finishes by itself, or null
 * when playback stops there: the end of the queue with repeat off.
 */
export function positionAfterFinish(state: MusicQueueState): number | null {
  if (state.order.length === 0) return null;
  if (state.repeat === "one") return state.position;
  if (state.position + 1 < state.order.length) return state.position + 1;
  return state.repeat === "all" ? 0 : null;
}

/** The track that plays once the current one finishes by itself, if any. */
export function trackAfterFinish(state: MusicQueueState): MusicTrack | null {
  const position = positionAfterFinish(state);
  const index = position === null ? undefined : state.order[position];
  return index === undefined ? null : (state.tracks[index] ?? null);
}

/** Whether Next has somewhere to go: Next skips repeat one, and wraps only on repeat all. */
export function hasNextTrack(state: MusicQueueState): boolean {
  return (
    state.position + 1 < state.order.length || (state.repeat === "all" && state.order.length > 0)
  );
}

function startAt(state: MusicQueueState, position: number): MusicQueueState {
  return { ...state, position, ended: false, startCount: state.startCount + 1 };
}

export function musicQueueReducer(
  state: MusicQueueState,
  action: MusicQueueAction,
): MusicQueueState {
  switch (action.type) {
    case "load": {
      if (action.tracks.length === 0) return { ...EMPTY_MUSIC_QUEUE, repeat: state.repeat };
      const start = Math.min(Math.max(0, action.startIndex), action.tracks.length - 1);
      return {
        tracks: action.tracks,
        order: action.shuffle
          ? shuffledOrder(action.tracks.length, start, action.random ?? Math.random)
          : identityOrder(action.tracks.length),
        position: action.shuffle ? 0 : start,
        shuffle: action.shuffle,
        repeat: state.repeat,
        source: action.source ?? null,
        radio: action.radio ?? null,
        ended: false,
        startCount: state.startCount + 1,
      };
    }
    case "append": {
      if (action.tracks.length === 0) return state;
      const added = action.tracks.map((_, index) => state.tracks.length + index);
      const tracks = action.autoplay
        ? action.tracks.map((track) => ({ ...track, autoplay: true }))
        : action.tracks;
      // Nothing is playing in an empty queue or one that has ended, so the
      // first added track starts; otherwise the track playing keeps playing.
      const starts = state.tracks.length === 0 || state.ended;
      return {
        ...state,
        tracks: [...state.tracks, ...tracks],
        order: [...state.order, ...added],
        position: starts ? state.order.length : state.position,
        // Tracks the listener adds from elsewhere join the queue, so it no
        // longer is its source, nor a radio.
        source: action.autoplay ? state.source : null,
        radio: action.autoplay ? state.radio : null,
        ended: false,
        startCount: starts ? state.startCount + 1 : state.startCount,
      };
    }
    case "remove": {
      const index = state.order[action.position];
      if (index === undefined || action.position === state.position) return state;
      // The track leaves `tracks` too, so that switching shuffle off, which
      // rebuilds the order from it, does not bring the track back.
      return {
        ...state,
        tracks: state.tracks.filter((_, i) => i !== index),
        order: state.order
          .filter((_, position) => position !== action.position)
          .map((i) => (i > index ? i - 1 : i)),
        position: action.position < state.position ? state.position - 1 : state.position,
      };
    }
    case "finished": {
      const position = positionAfterFinish(state);
      if (position !== null) return startAt(state, position);
      return state.ended ? state : { ...state, ended: true };
    }
    case "next":
      if (!hasNextTrack(state)) return state;
      return startAt(state, (state.position + 1) % state.order.length);
    case "previous":
      if (state.order.length === 0) return state;
      if (state.position > 0) return startAt(state, state.position - 1);
      return startAt(state, state.repeat === "all" ? state.order.length - 1 : 0);
    case "jump":
      if (action.position < 0 || action.position >= state.order.length) return state;
      return startAt(state, action.position);
    case "restart":
      return state.order.length === 0 ? state : startAt(state, state.position);
    case "toggleShuffle": {
      const playing = state.order[state.position];
      if (playing === undefined) return { ...state, shuffle: !state.shuffle };
      // The track playing keeps playing: it leads the shuffle, or keeps its
      // place when the queue goes back to its own order.
      return state.shuffle
        ? { ...state, shuffle: false, order: identityOrder(state.tracks.length), position: playing }
        : {
            ...state,
            shuffle: true,
            order: shuffledOrder(state.tracks.length, playing, action.random ?? Math.random),
            position: 0,
          };
    }
    case "cycleRepeat":
      return { ...state, repeat: REPEAT_CYCLE[state.repeat] };
    case "restore": {
      const { queue } = action;
      if (state.tracks.length > 0 || queue.order[queue.position] === undefined) return state;
      const startCount = state.startCount + 1;
      return {
        ...queue,
        ended: false,
        startCount,
        restored: { startCount, seconds: Math.max(0, action.seconds) },
      };
    }
    case "clear":
      return { ...EMPTY_MUSIC_QUEUE, repeat: state.repeat };
  }
}
