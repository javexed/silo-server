package models

// The release types of a music album, stored in media_items.album_release_type
// and sent as a music album's release_type. A single and an EP are one type.
const (
	MusicReleaseAlbum       = "album"
	MusicReleaseLive        = "live"
	MusicReleaseCompilation = "compilation"
	MusicReleaseSingle      = "single"
)
