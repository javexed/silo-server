-- +goose Up
-- Similar artists by MusicBrainz artist ID, as an outside source of listening
-- data names them, kept so that a music radio never asks that source while
-- something plays. A background task fills and refreshes it for the artists
-- the library's tracks name (episodes.artist_mbid); nothing else writes it.
--
-- music_similar_artist_fetches records each artist that was asked about, with
-- or without an answer, so that an artist the source knows nothing of is not
-- asked about again until the refresh interval has passed.
CREATE TABLE public.music_similar_artist_fetches (
    artist_mbid text NOT NULL,
    fetched_at timestamp with time zone DEFAULT now() NOT NULL,
    succeeded boolean NOT NULL,
    CONSTRAINT music_similar_artist_fetches_pkey PRIMARY KEY (artist_mbid)
);

-- score is the source's similarity scaled to (0, 1], 1 for the most similar
-- artist of artist_mbid.
CREATE TABLE public.music_similar_artists (
    artist_mbid text NOT NULL,
    similar_mbid text NOT NULL,
    score real NOT NULL,
    CONSTRAINT music_similar_artists_pkey PRIMARY KEY (artist_mbid, similar_mbid),
    CONSTRAINT music_similar_artists_artist_fkey FOREIGN KEY (artist_mbid)
        REFERENCES public.music_similar_artist_fetches(artist_mbid) ON DELETE CASCADE
);

-- +goose Down
DROP TABLE public.music_similar_artists;
DROP TABLE public.music_similar_artist_fetches;
