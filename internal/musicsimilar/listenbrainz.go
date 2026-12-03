package musicsimilar

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
)

const (
	// listenBrainzBaseURL is ListenBrainz's public dataset host. Its
	// similar-artists dataset needs no account and no key.
	listenBrainzBaseURL = "https://labs.api.listenbrainz.org"
	// listenBrainzAlgorithm names the similarity dataset to read: the one the
	// ListenBrainz site itself shows for an artist.
	listenBrainzAlgorithm = "session_based_days_7500_session_300_contribution_5_threshold_10_limit_100_filter_True_skip_30"
	// listenBrainzMinInterval spaces requests. The host publishes no budget
	// for this dataset; one request a second is far inside what its API
	// allows, and a library's artists are done in the background anyway.
	listenBrainzMinInterval = time.Second
	// listenBrainzUserAgent names the software and nothing about the server
	// or its people.
	listenBrainzUserAgent = "silo-server (music radio; +https://siloserver.org)"
	listenBrainzMaxBody   = 2 << 20
	listenBrainzTimeout   = 20 * time.Second
)

var mbidPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// ListenBrainz reads similar artists from ListenBrainz's public
// similar-artists dataset. A request names one MusicBrainz artist ID and
// nothing else: no account, no listening data, nothing about the library.
type ListenBrainz struct {
	baseURL string
	client  *http.Client

	mu   sync.Mutex
	last time.Time
	wait func(ctx context.Context, d time.Duration) error
}

// ListenBrainzOptions configures the client.
type ListenBrainzOptions struct {
	// ProxyURL, when set, is the HTTP proxy these requests go through, and
	// only these: the client has a transport of its own, so no other
	// outbound traffic of the server is routed by it. Empty connects
	// directly, without reading the process's proxy environment.
	ProxyURL string
	// BaseURL replaces the dataset host, for tests.
	BaseURL string
}

// NewListenBrainz returns the client, or an error for a proxy URL that is
// not one.
func NewListenBrainz(opts ListenBrainzOptions) (*ListenBrainz, error) {
	transport := &http.Transport{
		// No proxy unless one is named here: the environment's is not this
		// feature's to pick up.
		Proxy:                 nil,
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: listenBrainzTimeout,
		MaxIdleConns:          2,
		IdleConnTimeout:       60 * time.Second,
	}
	if raw := strings.TrimSpace(opts.ProxyURL); raw != "" {
		proxy, err := url.Parse(raw)
		if err != nil || proxy.Host == "" || (proxy.Scheme != "http" && proxy.Scheme != "https") {
			return nil, errors.New("similar artists: proxy URL must be http://host:port or https://host:port")
		}
		transport.Proxy = http.ProxyURL(proxy)
	}
	base := strings.TrimRight(strings.TrimSpace(opts.BaseURL), "/")
	if base == "" {
		base = listenBrainzBaseURL
	}
	return &ListenBrainz{
		baseURL: base,
		client:  &http.Client{Transport: transport, Timeout: listenBrainzTimeout},
		wait:    sleepContext,
	}, nil
}

func sleepContext(ctx context.Context, d time.Duration) error {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

// pace waits until a request may be sent, at most one each
// listenBrainzMinInterval.
func (c *ListenBrainz) pace(ctx context.Context) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if since := time.Since(c.last); !c.last.IsZero() && since < listenBrainzMinInterval {
		if err := c.wait(ctx, listenBrainzMinInterval-since); err != nil {
			return err
		}
	}
	c.last = time.Now()
	return nil
}

// SimilarArtists implements Source.
func (c *ListenBrainz) SimilarArtists(ctx context.Context, artistMBID string) ([]SimilarArtist, error) {
	artistMBID = strings.ToLower(strings.TrimSpace(artistMBID))
	if !mbidPattern.MatchString(artistMBID) {
		return nil, fmt.Errorf("similar artists: %q is not a MusicBrainz ID", artistMBID)
	}
	if err := c.pace(ctx); err != nil {
		return nil, err
	}
	query := url.Values{"artist_mbids": {artistMBID}, "algorithm": {listenBrainzAlgorithm}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+"/similar-artists/json?"+query.Encode(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", listenBrainzUserAgent)
	req.Header.Set("Accept", "application/json")
	res, err := c.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("similar artists: request failed: %w", err)
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode == http.StatusTooManyRequests || res.StatusCode == http.StatusServiceUnavailable {
		return nil, fmt.Errorf("%w: status %d", ErrRateLimited, res.StatusCode)
	}
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("similar artists: status %d", res.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, listenBrainzMaxBody+1))
	if err != nil {
		return nil, fmt.Errorf("similar artists: read answer: %w", err)
	}
	if len(body) > listenBrainzMaxBody {
		return nil, fmt.Errorf("similar artists: answer over %d bytes", listenBrainzMaxBody)
	}
	return parseListenBrainzSimilarArtists(body, artistMBID)
}

// parseListenBrainzSimilarArtists reads the dataset's answer: a list of
// artists, each with a raw score that only orders them. Scores are scaled so
// that the most similar artist has 1.
func parseListenBrainzSimilarArtists(body []byte, artistMBID string) ([]SimilarArtist, error) {
	var rows []struct {
		MBID  string  `json:"artist_mbid"`
		Score float64 `json:"score"`
	}
	if err := json.Unmarshal(body, &rows); err != nil {
		return nil, fmt.Errorf("similar artists: answer is not the expected list: %w", err)
	}
	similar := make([]SimilarArtist, 0, len(rows))
	seen := map[string]bool{artistMBID: true}
	top := 0.0
	for _, row := range rows {
		mbid := strings.ToLower(strings.TrimSpace(row.MBID))
		if row.Score <= 0 || seen[mbid] || !mbidPattern.MatchString(mbid) {
			continue
		}
		seen[mbid] = true
		top = max(top, row.Score)
		similar = append(similar, SimilarArtist{MBID: mbid, Score: row.Score})
	}
	for i := range similar {
		similar[i].Score /= top
	}
	// The dataset answers most similar first; keep that whatever it sent.
	sortSimilarArtists(similar)
	return similar, nil
}
