-- +goose NO TRANSACTION
-- +goose Up
-- A music radio finds the tracks of an artist's similar artists by the
-- MusicBrainz artist ID stored on each track; only music tracks have one.
--
-- CONCURRENTLY avoids blocking episode writes during the build; it cannot run
-- inside a transaction, hence the NO TRANSACTION annotation above. The index
-- is dropped first so a build that failed part-way, leaving an invalid index,
-- is replaced.
DROP INDEX CONCURRENTLY IF EXISTS public.idx_episodes_artist_mbid;
CREATE INDEX CONCURRENTLY idx_episodes_artist_mbid
    ON public.episodes USING btree (artist_mbid) WHERE artist_mbid <> '';

-- +goose Down
DROP INDEX CONCURRENTLY IF EXISTS public.idx_episodes_artist_mbid;
