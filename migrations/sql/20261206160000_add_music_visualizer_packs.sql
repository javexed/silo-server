-- +goose Up
-- +goose StatementBegin
-- The visualizer packs an administrator uploads for the music television
-- (docs/architecture/music-visualizer-packs.md). id is the pack's own, from
-- its manifest; uploading a pack with an id that is here replaces it.
-- sha256 is the hash of the uploaded zip, whose bytes live in the assets
-- blob store under visualizer-packs/<sha256>.zip. manifest is the pack's
-- manifest as it was checked, defaults filled in. A pack that is not enabled
-- is kept but not listed for televisions and not served. The packs that ship
-- with the server have no row.
CREATE TABLE public.music_visualizer_packs (
    id         text        PRIMARY KEY,
    sha256     text        NOT NULL,
    manifest   jsonb       NOT NULL,
    bytes      integer     NOT NULL,
    enabled    boolean     NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TABLE IF EXISTS public.music_visualizer_packs;
-- +goose StatementEnd
