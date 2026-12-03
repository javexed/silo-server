package main

import (
	"log/slog"
	"os"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Silo-Server/silo-server/internal/musicsimilar"
)

const (
	// envMusicSimilarArtists names the source of similar artists for the
	// music radio. "listenbrainz" is the only one; unset, the server asks
	// no one and the radio works from the library and the profile alone.
	envMusicSimilarArtists = "SILO_MUSIC_SIMILAR_ARTISTS"
	// envMusicSimilarArtistsProxy is an HTTP proxy for that source's
	// requests alone, such as http://proxy.lan:8888. No other outbound
	// request of the server uses it.
	envMusicSimilarArtistsProxy = "SILO_MUSIC_SIMILAR_ARTISTS_PROXY"
)

// newMusicSimilarArtistsRefresher builds the background fetch of similar
// artists from the environment. It returns nil, which turns the fetch off,
// when no source is named or the configuration cannot be used.
func newMusicSimilarArtistsRefresher(pool *pgxpool.Pool) *musicsimilar.Refresher {
	source := strings.ToLower(strings.TrimSpace(os.Getenv(envMusicSimilarArtists)))
	switch source {
	case "":
		return nil
	case "listenbrainz":
	default:
		slog.Warn("music similar artists: unknown source; the fetch stays off", "component", "musicsimilar",
			"variable", envMusicSimilarArtists, "source", source)
		return nil
	}
	proxy := strings.TrimSpace(os.Getenv(envMusicSimilarArtistsProxy))
	client, err := musicsimilar.NewListenBrainz(musicsimilar.ListenBrainzOptions{ProxyURL: proxy})
	if err != nil {
		slog.Warn("music similar artists: the fetch stays off", "component", "musicsimilar",
			"variable", envMusicSimilarArtistsProxy, "error", err)
		return nil
	}
	slog.Info("music similar artists: fetching from ListenBrainz in the background", "component", "musicsimilar",
		"through_proxy", proxy != "")
	return musicsimilar.NewRefresher(client, musicsimilar.NewPostgresStore(pool))
}
