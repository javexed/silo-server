-- +goose Up
-- The lyrics of a music track, as a scan reads them from the track's file:
-- its lyrics tag (ID3 USLT, a Vorbis LYRICS comment, the MP4 lyrics atom) or
-- an .lrc file beside it, which comes before the tag. The text is kept as it
-- was written, LRC timestamps included; synced says whether it has any.
--
-- sidecar_version names the .lrc file seen beside the track when the row was
-- written, by size and modification time, and is empty when there was none.
-- A scan compares it to find a folder whose audio files are unchanged but
-- whose .lrc files are not. A track that has such a file with nothing to
-- show in it and no lyrics tag keeps a row with empty lyrics for that.
CREATE TABLE public.music_track_lyrics (
    episode_id text NOT NULL,
    lyrics text NOT NULL,
    synced boolean DEFAULT false NOT NULL,
    source text NOT NULL,
    sidecar_version text DEFAULT ''::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT music_track_lyrics_pkey PRIMARY KEY (episode_id),
    CONSTRAINT music_track_lyrics_source_check CHECK (source = ANY (ARRAY['tag'::text, 'sidecar'::text])),
    CONSTRAINT music_track_lyrics_episode_fkey FOREIGN KEY (episode_id)
        REFERENCES public.episodes(content_id) ON DELETE CASCADE
);

-- +goose Down
DROP TABLE public.music_track_lyrics;
