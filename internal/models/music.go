package models

// The release types of a music album, stored in media_items.album_release_type
// and sent as a music album's release_type. A single and an EP are one type.
const (
	MusicReleaseAlbum       = "album"
	MusicReleaseLive        = "live"
	MusicReleaseCompilation = "compilation"
	MusicReleaseSingle      = "single"
)

// MusicReleaseLoose is the album_release_type of an item that is not a release
// at all: the tracks of one folder that name no album in their tags, which a
// scan keeps under one item as it keeps an album's. Such an item gives its
// tracks a parent, a library and an artist, and is never listed as a title:
// see catalog.AccessFilter.IncludeLooseTracks.
const MusicReleaseLoose = "loose"
