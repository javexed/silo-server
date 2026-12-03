// Package musicsimilar keeps a local copy of which artists are similar to
// which, by MusicBrainz artist ID, for the music radio to read.
//
// The data comes from outside the server, so the package is split along that
// line. Source is the outside: one call that names the artists similar to
// one artist. ListenBrainz is the Source the server ships, behind an
// operator's switch and off by default. Store is the copy in the database.
// Refresher moves data from one to the other in a background task, a few
// artists at a time and no faster than the source allows. A radio reads the
// Store only, so nothing that plays ever waits on, or fails with, the
// network.
//
// Source is where a metadata plugin capability would attach: the core/plugin
// rule puts services with many possible implementations (ListenBrainz,
// Last.fm, a local model) behind plugins.
package musicsimilar

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"
)

// SimilarArtist is one artist similar to another.
type SimilarArtist struct {
	// MBID is the similar artist's MusicBrainz ID, lower case.
	MBID string
	// Score is how similar, in (0, 1]: 1 for the most similar artist.
	Score float64
}

// Source names the artists similar to one artist.
type Source interface {
	// SimilarArtists returns the artists similar to the artist with this
	// MusicBrainz ID, most similar first; none when the source knows the
	// artist but has nothing for it. An error wrapping ErrRateLimited asks
	// the caller to stop asking for now.
	SimilarArtists(ctx context.Context, artistMBID string) ([]SimilarArtist, error)
}

// ErrRateLimited is returned by a Source that was told to slow down.
var ErrRateLimited = errors.New("similar-artists source is rate limited")

// Store is the local copy of similar artists.
type Store interface {
	// DueArtists returns up to limit MusicBrainz artist IDs that tracks of
	// the library name and that were never asked about, or last asked about
	// before the cutoff.
	DueArtists(ctx context.Context, before time.Time, limit int) ([]string, error)
	// Save replaces what is kept for one artist and records the fetch.
	// succeeded is false when the source failed for this artist.
	Save(ctx context.Context, artistMBID string, similar []SimilarArtist, succeeded bool) error
}

const (
	// RefreshInterval is how long an artist's similar artists are kept
	// before they are asked for again. Similarity moves slowly.
	RefreshInterval = 30 * 24 * time.Hour
	// maxKeptPerArtist bounds the similar artists kept for one artist.
	maxKeptPerArtist = 60
	// refreshBatch is how many artists one read of the store hands out.
	refreshBatch = 200
)

// Refresher fills the Store from the Source.
type Refresher struct {
	source Source
	store  Store
	now    func() time.Time
}

// NewRefresher returns a Refresher, or nil without a source or a store: the
// feature is then off, and Refresh does nothing.
func NewRefresher(source Source, store Store) *Refresher {
	if source == nil || store == nil {
		return nil
	}
	return &Refresher{source: source, store: store, now: time.Now}
}

// RefreshResult counts one run.
type RefreshResult struct {
	Fetched     int  `json:"fetched"`
	Failed      int  `json:"failed"`
	RateLimited bool `json:"rate_limited,omitempty"`
}

// Refresh asks the source about every artist that is due, one after the
// other, until none is left, the context ends, or the source says to slow
// down. An artist the source fails for is recorded as asked, so one broken
// answer does not hold the queue; it is asked again after the interval.
// report, when not nil, is called after each artist with the count so far.
func (r *Refresher) Refresh(ctx context.Context, report func(done int)) (RefreshResult, error) {
	var result RefreshResult
	if r == nil {
		return result, nil
	}
	cutoff := r.now().Add(-RefreshInterval)
	for {
		due, err := r.store.DueArtists(ctx, cutoff, refreshBatch)
		if err != nil {
			return result, fmt.Errorf("list artists due for similar artists: %w", err)
		}
		if len(due) == 0 {
			return result, nil
		}
		for _, mbid := range due {
			if err := ctx.Err(); err != nil {
				return result, err
			}
			similar, err := r.source.SimilarArtists(ctx, mbid)
			switch {
			case errors.Is(err, ErrRateLimited):
				result.RateLimited = true
				return result, nil
			case err != nil && ctx.Err() != nil:
				return result, ctx.Err()
			case err != nil:
				slog.WarnContext(ctx, "similar artists: fetch failed", "component", "musicsimilar", "artist_mbid", mbid, "error", err)
				result.Failed++
			default:
				result.Fetched++
			}
			if len(similar) > maxKeptPerArtist {
				similar = similar[:maxKeptPerArtist]
			}
			if saveErr := r.store.Save(ctx, mbid, similar, err == nil); saveErr != nil {
				return result, fmt.Errorf("save similar artists of %s: %w", mbid, saveErr)
			}
			if report != nil {
				report(result.Fetched + result.Failed)
			}
		}
	}
}
