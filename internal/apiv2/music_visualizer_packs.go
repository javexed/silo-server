package apiv2

import (
	"context"
	"errors"
	"io"
	"net/http"
	"reflect"
	"strconv"

	"github.com/danielgtaylor/huma/v2"
	"github.com/go-chi/chi/v5"

	"github.com/Silo-Server/silo-server/internal/ratelimit"
	"github.com/Silo-Server/silo-server/internal/visualizerpacks"
)

// The music television's visualizer packs
// (docs/architecture/music-visualizer-packs.md): a television lists the packs
// it may draw and frames each one's document; an administrator uploads,
// enables, disables and removes packs.

// MusicVisualizerPackService is the visualizer pack library
// (*visualizerpacks.Library).
type MusicVisualizerPackService interface {
	HasStorage() bool
	List(ctx context.Context, enabledOnly bool) ([]visualizerpacks.Installed, error)
	Install(ctx context.Context, data []byte) (visualizerpacks.Installed, error)
	SetEnabled(ctx context.Context, id string, enabled bool) (visualizerpacks.Installed, error)
	Delete(ctx context.Context, id string) error
	Frame(ctx context.Context, id string) (visualizerpacks.Built, error)
}

// musicVisualizerPackFormOverhead is the multipart framing allowance above
// the zip's cap; the cap itself is enforced on the file part.
const musicVisualizerPackFormOverhead = 64 << 10

const (
	musicVisualizerPackIDParam   = "pack_id"
	musicVisualizerPackIDPattern = `^[a-z0-9]+(-[a-z0-9]+)*$`
	musicVisualizerPacksWhat     = "visualizer packs"
	contentSecurityPolicyField   = "Content-Security-Policy"
)

// MusicVisualizerPackSettingOption is one choice of a select setting.
type MusicVisualizerPackSettingOption struct {
	Value string `json:"value" example:"slow"`
	Label string `json:"label" example:"Slow"`
}

// MusicVisualizerPackSetting is one value of a pack that a television may set.
type MusicVisualizerPackSetting struct {
	Key     string                             `json:"key" doc:"The name the pack knows the setting by" example:"rays"`
	Type    string                             `json:"type" enum:"boolean,number,select" example:"number"`
	Label   string                             `json:"label" doc:"What the pack calls the setting, in the pack's own language" example:"Rays"`
	Default any                                `json:"default" doc:"A boolean, a number or the value of an option, by type"`
	Min     *float64                           `json:"min,omitempty" doc:"With type number" example:"24"`
	Max     *float64                           `json:"max,omitempty" doc:"With type number" example:"192"`
	Step    *float64                           `json:"step,omitempty" doc:"With type number, when the pack names one" example:"24"`
	Options []MusicVisualizerPackSettingOption `json:"options,omitempty" doc:"With type select"`
}

// MusicVisualizerPack is one visualizer pack.
type MusicVisualizerPack struct {
	ID            string                       `json:"id" doc:"The pack's id, from its manifest" example:"ferrofluid"`
	Name          string                       `json:"name" doc:"The pack's name, in the pack's own language" example:"Ferrofluid"`
	Version       string                       `json:"version" example:"1.0.0"`
	Author        string                       `json:"author" example:"Silo"`
	License       string                       `json:"license" doc:"The license the pack's author names for it" example:"AGPL-3.0-only"`
	Description   string                       `json:"description" doc:"Empty when the pack gives none" example:"A dish of black magnetic liquid in a dark studio."`
	Builtin       bool                         `json:"builtin" doc:"true for a pack that ships with the server: it cannot be disabled or removed"`
	Enabled       bool                         `json:"enabled" doc:"Whether televisions may draw the pack. listMusicVisualizerPacks answers enabled packs only"`
	Needs         []string                     `json:"needs" nullable:"false" doc:"What the pack draws with, each of 2d, webgl2, webgpu: a television that lacks one does not offer the pack" example:"webgl2"`
	Tier          string                       `json:"tier" enum:"light,full" doc:"The least graphics tier of a television that offers the pack" example:"full"`
	CoversView    bool                         `json:"covers_view" doc:"true when the pack paints the whole view; false when it draws over the television's collage of covers"`
	FrameRate     int                          `json:"frame_rate" enum:"30,60" doc:"How many frames of music a second the television sends the pack at most" example:"60"`
	QualityLevels int                          `json:"quality_levels" minimum:"1" maximum:"4" doc:"How many levels of quality the pack has for the television to step down through when its frames come late" example:"3"`
	Stereo        bool                         `json:"stereo" doc:"Whether the pack asks for each channel's own spectrum"`
	Settings      []MusicVisualizerPackSetting `json:"settings" nullable:"false" doc:"The values a television may set; empty, never null, for a pack without any"`
	Revision      string                       `json:"revision" doc:"Changes when what frame_url serves does" example:"3b1f0c6d5a4e9788"`
	FrameURL      string                       `json:"frame_url" format:"uri-reference" doc:"The pack's document, for a sandboxed frame" example:"/api/v2/catalog/music-visualizer-packs/ferrofluid/frame"`
	Bytes         int                          `json:"bytes" doc:"The size of the uploaded zip; 0 for a built-in pack" example:"48211"`
}

// MusicVisualizerPackList is the packs of a server.
type MusicVisualizerPackList struct {
	Packs []MusicVisualizerPack `json:"packs" nullable:"false" doc:"The built-in packs first, then the uploaded ones by name"`
}

// AdminMusicVisualizerPackList is the packs of a server, as an administrator
// sees them.
type AdminMusicVisualizerPackList struct {
	Packs            []MusicVisualizerPack `json:"packs" nullable:"false" doc:"The built-in packs first, then the uploaded ones by name, disabled ones among them"`
	UploadsAvailable bool                  `json:"uploads_available" doc:"false on a server without asset storage, which keeps no uploaded packs"`
	MaxUploadBytes   int                   `json:"max_upload_bytes" doc:"The largest zip uploadAdminMusicVisualizerPack takes" example:"8388608"`
}

type MusicVisualizerPackListOutput struct {
	Body MusicVisualizerPackList
}
type AdminMusicVisualizerPackListOutput struct {
	Body AdminMusicVisualizerPackList
}
type AdminMusicVisualizerPackForm struct {
	File huma.FormFile `form:"file" contentType:"application/zip,application/x-zip-compressed,application/octet-stream" required:"true" doc:"The pack: a zip with manifest.json at its root, at most 8 MiB."`
}
type AdminMusicVisualizerPackUploadInput struct {
	RawBody huma.MultipartFormFiles[AdminMusicVisualizerPackForm]
}
type AdminMusicVisualizerPackOutput struct {
	Body MusicVisualizerPack
}
type AdminMusicVisualizerPackUploadOutput struct {
	Location string `header:"Location"`
	Body     MusicVisualizerPack
}
type AdminMusicVisualizerPackIDInput struct {
	PackID string `path:"pack_id" pattern:"^[a-z0-9]+(-[a-z0-9]+)*$" minLength:"2" maxLength:"40" doc:"The pack's id" example:"my-pack"`
}

// AdminMusicVisualizerPackPatch is the updateAdminMusicVisualizerPack body.
type AdminMusicVisualizerPackPatch struct {
	Enabled bool `json:"enabled" doc:"Whether televisions may draw the pack"`
}
type AdminMusicVisualizerPackUpdateInput struct {
	PackID string `path:"pack_id" pattern:"^[a-z0-9]+(-[a-z0-9]+)*$" minLength:"2" maxLength:"40" doc:"The pack's id" example:"my-pack"`
	Body   AdminMusicVisualizerPackPatch
}

func musicVisualizerPackFrameURL(id string) string {
	return Prefix + "/catalog/music-visualizer-packs/" + id + "/frame"
}

func musicVisualizerPackOf(pack visualizerpacks.Installed) MusicVisualizerPack {
	m := pack.Manifest
	settings := make([]MusicVisualizerPackSetting, 0, len(m.Settings))
	for _, s := range m.Settings {
		out := MusicVisualizerPackSetting{Key: s.Key, Type: s.Type, Label: s.Label, Default: s.Default, Min: s.Min, Max: s.Max, Step: s.Step}
		for _, option := range s.Options {
			out.Options = append(out.Options, MusicVisualizerPackSettingOption{Value: option.Value, Label: option.Label})
		}
		settings = append(settings, out)
	}
	needs := m.Needs
	if needs == nil {
		needs = []string{}
	}
	revision := pack.Digest
	if len(revision) > 16 {
		revision = revision[:16]
	}
	return MusicVisualizerPack{
		ID: m.ID, Name: m.Name, Version: m.Version, Author: m.Author, License: m.License, Description: m.Description,
		Builtin: pack.Builtin, Enabled: pack.Enabled, Needs: needs, Tier: m.Tier, CoversView: m.CoversView,
		FrameRate: m.FrameRate, QualityLevels: m.QualityLevels, Stereo: m.Audio.Stereo, Settings: settings,
		Revision: revision, FrameURL: musicVisualizerPackFrameURL(m.ID), Bytes: pack.Bytes,
	}
}

func (reg *Registry) musicVisualizerPackList(ctx context.Context, enabledOnly bool) ([]MusicVisualizerPack, *Problem) {
	if reg.deps.MusicVisualizerPacks == nil {
		return nil, unavailable(musicVisualizerPacksWhat)
	}
	list, err := reg.deps.MusicVisualizerPacks.List(ctx, enabledOnly)
	if err != nil {
		return nil, serviceProblem(err)
	}
	packs := make([]MusicVisualizerPack, 0, len(list))
	for _, pack := range list {
		packs = append(packs, musicVisualizerPackOf(pack))
	}
	return packs, nil
}

// musicVisualizerPackProblem says what the library refused, and nil for an
// error that is not the library's to name.
func musicVisualizerPackProblem(err error) *Problem {
	if refused, ok := visualizerpacks.AsInvalid(err); ok {
		return NewProblem(TypeValidationFailed, "The pack did not pass the checks; see errors.").
			WithErrors(ProblemError{Location: locationBodyFile, Code: codeInvalid, Detail: refused.Field + ": " + refused.Detail})
	}
	switch {
	case errors.Is(err, visualizerpacks.ErrArchiveTooLarge):
		return NewProblem(TypePayloadTooLarge, "The pack exceeds the 8 MiB limit.")
	case errors.Is(err, visualizerpacks.ErrStorageUnavailable):
		return NewProblem(TypeCapabilityNotConfigured, "Visualizer packs need asset storage, which this server has not configured.")
	case errors.Is(err, visualizerpacks.ErrLibraryFull):
		return NewProblem(TypeConflict, "The server holds its maximum of "+strconv.Itoa(visualizerpacks.MaxInstalled)+" uploaded visualizer packs; remove one first.")
	case errors.Is(err, visualizerpacks.ErrBuiltin):
		return NewProblem(TypeConflict, "The pack ships with the server and cannot be changed.")
	case errors.Is(err, visualizerpacks.ErrNotFound):
		return NewProblem(TypeNotFound, "No visualizer pack has that id.")
	}
	return serviceProblem(err)
}

func registerMusicVisualizerPacks(reg *Registry) {
	Register(reg, viewerOperation(humaOp(http.MethodGet, Prefix+"/catalog/music-visualizer-packs", "listMusicVisualizerPacks", "catalog",
		"List the visualizer packs a music television may draw: the built-in ones and the uploaded ones that are enabled.")),
		func(ctx context.Context, _ *struct{}) (*MusicVisualizerPackListOutput, error) {
			packs, p := reg.musicVisualizerPackList(ctx, true)
			if p != nil {
				return nil, p
			}
			return &MusicVisualizerPackListOutput{Body: MusicVisualizerPackList{Packs: packs}}, nil
		})

	Register(reg, Operation{Operation: humaOp(http.MethodGet, Prefix+"/admin/music-visualizer-packs", "listAdminMusicVisualizerPacks", "admin-settings",
		"List every visualizer pack of the server, disabled ones among them, and whether packs can be uploaded."), Class: ClassActingAdmin, ServiceBacked: true},
		func(ctx context.Context, _ *struct{}) (*AdminMusicVisualizerPackListOutput, error) {
			packs, p := reg.musicVisualizerPackList(ctx, false)
			if p != nil {
				return nil, p
			}
			return &AdminMusicVisualizerPackListOutput{Body: AdminMusicVisualizerPackList{
				Packs: packs, UploadsAvailable: reg.deps.MusicVisualizerPacks.HasStorage(), MaxUploadBytes: visualizerpacks.MaxArchiveBytes,
			}}, nil
		})

	upload := humaOp(http.MethodPost, Prefix+"/admin/music-visualizer-packs", "uploadAdminMusicVisualizerPack", "admin-settings",
		"Add a visualizer pack from its zip, or replace the pack that has its id. The zip is checked whole: its manifest, and the names, kinds and sizes of its files. A new pack is enabled; a replaced one stays as it was. No automatic retry: a delayed retry can bring back a pack removed in between.")
	upload.DefaultStatus = http.StatusCreated
	upload.Errors = append(upload.Errors, http.StatusConflict)
	Register(reg, Operation{Operation: upload, Class: ClassActingAdmin, DemoRestricted: true, ServiceBacked: true, RetrySafety: RetrySafetyNonRetryable, MaxBodyBytes: visualizerpacks.MaxArchiveBytes + musicVisualizerPackFormOverhead},
		func(ctx context.Context, in *AdminMusicVisualizerPackUploadInput) (*AdminMusicVisualizerPackUploadOutput, error) {
			if reg.deps.MusicVisualizerPacks == nil {
				return nil, unavailable(musicVisualizerPacksWhat)
			}
			form := in.RawBody.Data()
			if form == nil || !form.File.IsSet {
				return nil, NewProblem(TypeValidationFailed, "The request did not pass validation; see errors.").
					WithErrors(ProblemError{Location: locationBodyFile, Code: codeRequired, Detail: "a pack's zip file is required"})
			}
			if form.File.Size > visualizerpacks.MaxArchiveBytes {
				return nil, musicVisualizerPackProblem(visualizerpacks.ErrArchiveTooLarge)
			}
			data, err := io.ReadAll(io.LimitReader(form.File, visualizerpacks.MaxArchiveBytes+1))
			if err != nil {
				return nil, NewProblem(TypeInternalError, "An unexpected error occurred.")
			}
			pack, err := reg.deps.MusicVisualizerPacks.Install(ctx, data)
			if err != nil {
				return nil, musicVisualizerPackProblem(err)
			}
			return &AdminMusicVisualizerPackUploadOutput{Location: Prefix + "/admin/music-visualizer-packs/" + pack.Manifest.ID, Body: musicVisualizerPackOf(pack)}, nil
		})

	update := humaOp(http.MethodPatch, Prefix+"/admin/music-visualizer-packs/{pack_id}", "updateAdminMusicVisualizerPack", "admin-settings",
		"Enable or disable an uploaded visualizer pack. A disabled pack is kept but not listed for televisions and not served. A built-in pack answers a conflict.")
	update.Errors = append(update.Errors, http.StatusConflict)
	Register(reg, Operation{Operation: update, Class: ClassActingAdmin, DemoRestricted: true, ServiceBacked: true, RetrySafety: RetrySafetyNaturalIdempotent},
		func(ctx context.Context, in *AdminMusicVisualizerPackUpdateInput) (*AdminMusicVisualizerPackOutput, error) {
			if reg.deps.MusicVisualizerPacks == nil {
				return nil, unavailable(musicVisualizerPacksWhat)
			}
			pack, err := reg.deps.MusicVisualizerPacks.SetEnabled(ctx, in.PackID, in.Body.Enabled)
			if err != nil {
				return nil, musicVisualizerPackProblem(err)
			}
			return &AdminMusicVisualizerPackOutput{Body: musicVisualizerPackOf(pack)}, nil
		})

	remove := humaOp(http.MethodDelete, Prefix+"/admin/music-visualizer-packs/{pack_id}", "deleteAdminMusicVisualizerPack", "admin-settings",
		"Remove an uploaded visualizer pack and delete its zip. A television that had chosen it draws another style. A built-in pack answers a conflict.")
	remove.DefaultStatus = http.StatusNoContent
	remove.Errors = append(remove.Errors, http.StatusConflict)
	Register(reg, Operation{Operation: remove, Class: ClassActingAdmin, DemoRestricted: true, ServiceBacked: true, RetrySafety: RetrySafetyNaturalIdempotent},
		func(ctx context.Context, in *AdminMusicVisualizerPackIDInput) (*struct{}, error) {
			if reg.deps.MusicVisualizerPacks == nil {
				return nil, unavailable(musicVisualizerPacksWhat)
			}
			if err := reg.deps.MusicVisualizerPacks.Delete(ctx, in.PackID); err != nil {
				return nil, musicVisualizerPackProblem(err)
			}
			return nil, nil
		})

	registerMusicVisualizerPackFrame(reg)
}

// registerMusicVisualizerPackFrame registers the one route that serves a
// pack (serveMusicVisualizerPackFrame), for GET and HEAD.
func registerMusicVisualizerPackFrame(reg *Registry) {
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		id := "getMusicVisualizerPackFrame"
		if method == http.MethodHead {
			id = "headMusicVisualizerPackFrame"
		}
		raw := humaOp(method, Prefix+"/catalog/music-visualizer-packs/{pack_id}/frame", id, "catalog",
			"Read a visualizer pack as the one HTML document it is served as, for a sandboxed frame. The response's own Content-Security-Policy sandboxes the document and gives it no network, however it is opened.")
		text := func() *huma.Schema { return &huma.Schema{Type: huma.TypeString} }
		raw.Parameters = []*huma.Param{
			{Name: musicVisualizerPackIDParam, In: paramInPath, Required: true, Schema: &huma.Schema{Type: huma.TypeString, Pattern: musicVisualizerPackIDPattern}},
			{Name: ifNoneMatchField, In: paramInHeader, Schema: text()},
		}
		headers := map[string]*huma.Param{directContentLength: {Schema: text()}, etagField: {Schema: text()}, directCacheControl: {Schema: text()}, contentSecurityPolicyField: {Schema: text()}, contentTypeOptions: {Schema: text()}, "Referrer-Policy": {Schema: text()}}
		content := map[string]*huma.MediaType{}
		if method == http.MethodGet {
			content["text/html"] = &huma.MediaType{Schema: &huma.Schema{Type: huma.TypeString}}
		}
		raw.Responses = map[string]*huma.Response{
			"200": {Description: "The pack's document (no body for HEAD)", Headers: headers, Content: content},
			"304": {Description: "Document unchanged", Headers: headers},
			"404": {Description: "Unknown, removed or disabled pack"},
			"429": {
				Description: "Visualizer pack request rate limit exceeded",
				Headers:     map[string]*huma.Header{"Retry-After": {Description: "Seconds to wait before retrying.", Schema: &huma.Schema{Type: huma.TypeInteger}}},
				Content:     map[string]*huma.MediaType{problemContentType: {Schema: reg.api.OpenAPI().Components.Schemas.Schema(reflect.TypeFor[Problem](), true, "")}},
			},
			"500": {Description: "The pack could not be read"},
			"503": {Description: "Visualizer packs are not available on this server"},
		}
		// Public: a frame's request carries no bearer token. A pack is code
		// for a browser to run, as the web client's own files are. Its own
		// per-address budget bounds what an unsigned caller can make the
		// server build and send.
		RegisterRaw(reg, RawOperation{Operation: Operation{Operation: raw, Class: ClassPublic, ServiceBacked: true, RateLimitBucket: ratelimit.MusicVisualizerPackFrameBucket}, Protocol: "visualizer-pack-frame", Reason: "An HTML document with its own security headers and HEAD/conditional HTTP semantics bypasses JSON encoding."}, http.HandlerFunc(reg.serveMusicVisualizerPackFrame))
	}
}

// serveMusicVisualizerPackFrame is the only way a pack's bytes leave the
// server as anything a browser runs.
//
// SECURITY: see "Security" in docs/architecture/music-visualizer-packs.md
// and the comment on frontendContentSecurityPolicy (internal/server). The
// web app allows scripts from its own origin, and a hostile book in the
// reader can name any address of this origin in a script element. So a pack
// is never answered as a script: every 200 of this route is one text/html
// document with nosniff, which a browser refuses as a script, a stylesheet
// or a worker, and the document's scripts are inline in it. As a document it
// always carries visualizerpacks.FrameContentSecurityPolicy, whose sandbox
// directive gives it an origin of its own, not this server's, in a frame and
// when its address is opened directly alike. Do not add a route that serves
// a pack's files one by one, and do not answer this one with another type.
func (reg *Registry) serveMusicVisualizerPackFrame(w http.ResponseWriter, r *http.Request) {
	w.Header().Set(contentTypeOptions, "nosniff")
	w.Header().Set(contentSecurityPolicyField, "default-src 'none'; sandbox")
	id := chi.URLParam(r, musicVisualizerPackIDParam)
	if !visualizerpacks.ValidID(id) {
		writeProblem(w, r, NewProblem(TypeNotFound, "Unknown visualizer pack."))
		return
	}
	if reg.deps.MusicVisualizerPacks == nil {
		writeProblem(w, r, unavailable(musicVisualizerPacksWhat))
		return
	}
	built, err := reg.deps.MusicVisualizerPacks.Frame(r.Context(), id)
	switch {
	case errors.Is(err, visualizerpacks.ErrNotFound):
		writeProblem(w, r, NewProblem(TypeNotFound, "Unknown visualizer pack."))
		return
	case errors.Is(err, visualizerpacks.ErrStorageUnavailable):
		writeProblem(w, r, unavailable(musicVisualizerPacksWhat))
		return
	case err != nil:
		writeProblem(w, r, serviceProblem(err))
		return
	}
	tag := EntityTag{Opaque: built.Digest}
	// The address stays when the pack is replaced: a browser asks again
	// each time, and the tag makes an unchanged pack a 304.
	w.Header().Set(directCacheControl, "no-cache")
	w.Header().Set(etagField, tag.String())
	w.Header().Set(contentSecurityPolicyField, visualizerpacks.FrameContentSecurityPolicy)
	w.Header().Set("Referrer-Policy", "no-referrer")
	if matched, p := EvaluateReadPreconditions("", r.Header.Get(ifNoneMatchField), tag); p != nil {
		w.Header().Set(directCacheControl, "no-store")
		writeProblem(w, r, p)
		return
	} else if matched {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set(directContentLength, strconv.Itoa(len(built.Document)))
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		// The document is a pack's markup and scripts, and is meant to be:
		// what keeps it from this origin is the policy above.
		_, _ = w.Write(built.Document)
	}
}
