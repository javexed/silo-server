// Package visualizerpacks is the music television's visualizer packs: the
// pack format (a zip with a manifest), the single sandboxed document a pack is
// served as, the packs that ship with the server, and the library of the ones
// an administrator uploads. docs/architecture/music-visualizer-packs.md is the
// design; nothing here is Silo's plugin system, whose plugins are trusted
// native programs.
package visualizerpacks

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"
)

// Format is the pack format and the protocol a pack speaks with the
// television, in one name: a manifest says it, and so does every message.
const Format = "silo-vis/1"

// ManifestName is the manifest's file name, at the root of the zip.
const ManifestName = "manifest.json"

// What a pack may ask of the browser.
const (
	NeedCanvas2D = "2d"
	NeedWebGL2   = "webgl2"
	NeedWebGPU   = "webgpu"
)

// The television's graphics tiers (graphicsTier.ts in the web client).
const (
	TierLight = "light"
	TierFull  = "full"
)

// Manifest limits.
const (
	maxManifestBytes = 64 << 10
	maxSettings      = 16
	maxOptions       = 16
	// MaxQualityLevels is how many levels of quality a pack may have for the
	// television to step down through when its frames come late.
	MaxQualityLevels = 4
)

// InvalidError is a pack that cannot be installed, said so that the person
// who built it can fix it: Field is where in the pack ("manifest.id",
// "archive", a file's path), Detail what is wrong there.
type InvalidError struct {
	Field  string
	Detail string
}

func (e *InvalidError) Error() string { return "visualizerpacks: " + e.Field + ": " + e.Detail }

func invalid(field, format string, args ...any) error {
	return &InvalidError{Field: field, Detail: fmt.Sprintf(format, args...)}
}

// AsInvalid returns err's InvalidError, if it is one.
func AsInvalid(err error) (*InvalidError, bool) {
	var target *InvalidError
	ok := errors.As(err, &target)
	return target, ok
}

// Manifest is a pack's manifest.json.
type Manifest struct {
	Format        string        `json:"format"`
	ID            string        `json:"id"`
	Name          string        `json:"name"`
	Version       string        `json:"version"`
	Author        string        `json:"author"`
	License       string        `json:"license"`
	Description   string        `json:"description,omitempty"`
	Entry         string        `json:"entry,omitempty"`
	Needs         []string      `json:"needs"`
	Tier          string        `json:"tier,omitempty"`
	CoversView    bool          `json:"covers_view,omitempty"`
	FrameRate     int           `json:"frame_rate,omitempty"`
	QualityLevels int           `json:"quality_levels,omitempty"`
	Audio         ManifestAudio `json:"audio,omitzero"`
	Settings      []Setting     `json:"settings,omitempty"`
}

// ManifestAudio is what a pack asks of the sound beyond what every pack gets.
type ManifestAudio struct {
	// Stereo asks for each channel's own spectrum, at four times the
	// resolution of the one every pack gets.
	Stereo bool `json:"stereo,omitempty"`
}

// The kinds of setting a pack may declare.
const (
	SettingBoolean = "boolean"
	SettingNumber  = "number"
	SettingSelect  = "select"
)

// Setting is one value of a pack that a television may set.
type Setting struct {
	Key     string          `json:"key"`
	Type    string          `json:"type"`
	Label   string          `json:"label"`
	Default any             `json:"default"`
	Min     *float64        `json:"min,omitempty"`
	Max     *float64        `json:"max,omitempty"`
	Step    *float64        `json:"step,omitempty"`
	Options []SettingOption `json:"options,omitempty"`
}

// SettingOption is one choice of a select setting.
type SettingOption struct {
	Value string `json:"value"`
	Label string `json:"label"`
}

var (
	idPattern      = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)
	versionPattern = regexp.MustCompile(`^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$`)
	keyPattern     = regexp.MustCompile(`^[a-z][a-z0-9_]{0,31}$`)
	entryPattern   = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,59}\.html$`)
)

// ValidID reports whether id has the shape of a pack's id: 2 to 40 lower-case
// letters, digits and single hyphens.
func ValidID(id string) bool {
	return len(id) >= 2 && len(id) <= 40 && idPattern.MatchString(id)
}

// line checks a one-line text of the manifest: there, no longer than limit,
// and without control characters.
func line(field, value string, limit int, required bool) error {
	if value == "" {
		if required {
			return invalid(field, "is required")
		}
		return nil
	}
	if strings.TrimSpace(value) != value {
		return invalid(field, "has leading or trailing space")
	}
	if utf8.RuneCountInString(value) > limit {
		return invalid(field, "is longer than %d characters", limit)
	}
	for _, r := range value {
		if r < 0x20 || r == 0x7f || r == utf8.RuneError {
			return invalid(field, "has a control character")
		}
	}
	return nil
}

// ParseManifest reads and checks a manifest, and fills in what it leaves to
// the defaults: the entry index.html, the light tier, sixty frames a second,
// one level of quality.
func ParseManifest(data []byte) (Manifest, error) {
	var m Manifest
	if len(data) > maxManifestBytes {
		return m, invalid("manifest", "is larger than %d bytes", maxManifestBytes)
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&m); err != nil {
		return Manifest{}, invalid("manifest", "is not a manifest this server reads: %s", strings.TrimPrefix(err.Error(), "json: "))
	}
	if decoder.More() {
		return Manifest{}, invalid("manifest", "has something after its object")
	}
	if m.Format != Format {
		return Manifest{}, invalid("manifest.format", "must be %q", Format)
	}
	if !ValidID(m.ID) {
		return Manifest{}, invalid("manifest.id", "must be 2 to 40 lower-case letters, digits and single hyphens")
	}
	for _, text := range []struct {
		field, value string
		limit        int
		required     bool
	}{
		{"manifest.name", m.Name, 40, true},
		{"manifest.author", m.Author, 80, true},
		{"manifest.license", m.License, 64, true},
		{"manifest.description", m.Description, 280, false},
	} {
		if err := line(text.field, text.value, text.limit, text.required); err != nil {
			return Manifest{}, err
		}
	}
	if !versionPattern.MatchString(m.Version) {
		return Manifest{}, invalid("manifest.version", "must be three numbers, as in 1.0.0")
	}
	if m.Entry == "" {
		m.Entry = "index.html"
	}
	if !entryPattern.MatchString(m.Entry) {
		return Manifest{}, invalid("manifest.entry", "must name an .html file at the root of the pack")
	}
	if len(m.Needs) == 0 {
		return Manifest{}, invalid("manifest.needs", "must name what the pack draws with: 2d, webgl2 or webgpu")
	}
	seen := map[string]bool{}
	for _, need := range m.Needs {
		if need != NeedCanvas2D && need != NeedWebGL2 && need != NeedWebGPU {
			return Manifest{}, invalid("manifest.needs", "%q is not one of 2d, webgl2, webgpu", need)
		}
		if seen[need] {
			return Manifest{}, invalid("manifest.needs", "names %q twice", need)
		}
		seen[need] = true
	}
	switch m.Tier {
	case "":
		m.Tier = TierLight
	case TierLight, TierFull:
	default:
		return Manifest{}, invalid("manifest.tier", "must be light or full")
	}
	switch m.FrameRate {
	case 0:
		m.FrameRate = 60
	case 30, 60:
	default:
		return Manifest{}, invalid("manifest.frame_rate", "must be 30 or 60")
	}
	if m.QualityLevels == 0 {
		m.QualityLevels = 1
	}
	if m.QualityLevels < 1 || m.QualityLevels > MaxQualityLevels {
		return Manifest{}, invalid("manifest.quality_levels", "must be 1 to %d", MaxQualityLevels)
	}
	if len(m.Settings) > maxSettings {
		return Manifest{}, invalid("manifest.settings", "has more than %d settings", maxSettings)
	}
	keys := map[string]bool{}
	for index := range m.Settings {
		if err := checkSetting(fmt.Sprintf("manifest.settings[%d]", index), &m.Settings[index]); err != nil {
			return Manifest{}, err
		}
		if keys[m.Settings[index].Key] {
			return Manifest{}, invalid(fmt.Sprintf("manifest.settings[%d].key", index), "is the key of an earlier setting")
		}
		keys[m.Settings[index].Key] = true
	}
	return m, nil
}

func checkSetting(field string, s *Setting) error {
	if !keyPattern.MatchString(s.Key) {
		return invalid(field+".key", "must be a lower-case letter and up to 31 more letters, digits and underscores")
	}
	if err := line(field+".label", s.Label, 40, true); err != nil {
		return err
	}
	switch s.Type {
	case SettingBoolean:
		if _, ok := s.Default.(bool); !ok {
			return invalid(field+".default", "must be true or false")
		}
		if s.Min != nil || s.Max != nil || s.Step != nil || len(s.Options) != 0 {
			return invalid(field, "a boolean setting has no min, max, step or options")
		}
	case SettingNumber:
		return checkNumberSetting(field, s)
	case SettingSelect:
		return checkSelectSetting(field, s)
	default:
		return invalid(field+".type", "must be boolean, number or select")
	}
	return nil
}

func checkNumberSetting(field string, s *Setting) error {
	value, ok := s.Default.(float64)
	if !ok {
		return invalid(field+".default", "must be a number")
	}
	if s.Min == nil || s.Max == nil || *s.Min >= *s.Max {
		return invalid(field, "a number setting needs min below max")
	}
	if value < *s.Min || value > *s.Max {
		return invalid(field+".default", "must lie between min and max")
	}
	if s.Step != nil && *s.Step <= 0 {
		return invalid(field+".step", "must be above 0")
	}
	if len(s.Options) != 0 {
		return invalid(field, "a number setting has no options")
	}
	return nil
}

func checkSelectSetting(field string, s *Setting) error {
	value, ok := s.Default.(string)
	if !ok {
		return invalid(field+".default", "must be the value of one of the options")
	}
	if len(s.Options) < 2 || len(s.Options) > maxOptions {
		return invalid(field+".options", "must be 2 to %d options", maxOptions)
	}
	if s.Min != nil || s.Max != nil || s.Step != nil {
		return invalid(field, "a select setting has no min, max or step")
	}
	found := false
	values := map[string]bool{}
	for index, option := range s.Options {
		at := fmt.Sprintf("%s.options[%d]", field, index)
		if !keyPattern.MatchString(option.Value) {
			return invalid(at+".value", "must be a lower-case letter and up to 31 more letters, digits and underscores")
		}
		if values[option.Value] {
			return invalid(at+".value", "is the value of an earlier option")
		}
		values[option.Value] = true
		if err := line(at+".label", option.Label, 40, true); err != nil {
			return err
		}
		found = found || option.Value == value
	}
	if !found {
		return invalid(field+".default", "must be the value of one of the options")
	}
	return nil
}
