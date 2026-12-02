import "@/pages/music/music.css";

/** The mark of the track that is loaded in the player: moving bars, still while paused. */
export default function PlayingBars({ paused }: { paused: boolean }) {
  return (
    <span aria-hidden="true" className="music-playing-bars" data-paused={paused}>
      <span />
      <span />
      <span />
    </span>
  );
}
