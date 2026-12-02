-- +goose Up
-- The release type of a music album as its files' tags name it: 'album',
-- 'live', 'compilation' or 'single' (a single or an EP), read from the
-- MusicBrainz album type that taggers such as beets and Picard write. Empty
-- when the tags name none, and for every other kind of item.
ALTER TABLE public.media_items
    ADD COLUMN album_release_type text DEFAULT ''::text NOT NULL;

-- +goose Down
ALTER TABLE public.media_items
    DROP COLUMN album_release_type;
