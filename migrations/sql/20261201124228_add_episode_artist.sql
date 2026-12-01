-- +goose Up
-- The artist of a music track, as its file's artist tag names it. An album is
-- credited to its album artist in item_people, which keys on media_items and
-- so cannot hold a credit for a track; a compilation's tracks each need
-- their own. Empty for every other kind of episode.
ALTER TABLE public.episodes
    ADD COLUMN artist text DEFAULT ''::text NOT NULL;

-- +goose Down
ALTER TABLE public.episodes
    DROP COLUMN artist;
