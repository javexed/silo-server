-- +goose Up
-- What a music radio picks similar tracks by, as each track's file tags name
-- it: the track's genres, normalized by the scanner (lower case, split, junk
-- values dropped, common synonyms folded), and the MusicBrainz ID of its
-- artist, which keys similar-artist data. Empty for a track without the tags
-- and for every other kind of episode.
ALTER TABLE public.episodes
    ADD COLUMN genres text[] DEFAULT '{}'::text[] NOT NULL,
    ADD COLUMN artist_mbid text DEFAULT ''::text NOT NULL;

-- +goose Down
ALTER TABLE public.episodes
    DROP COLUMN artist_mbid,
    DROP COLUMN genres;
