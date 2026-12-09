// Package samples creates a made-up messy Downloads folder (from the
// embedded sample-downloads.json) so you can try tidy without touching real
// files. The same manifest feeds the browser demo.
package samples

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

//go:embed sample-downloads.json
var manifest []byte

// File is one sample file description.
type File struct {
	Name       string `json:"name"`
	Modified   string `json:"modified"`
	MinutesAgo int    `json:"minutesAgo"`
	Content    string `json:"content"`
	Repeat     int    `json:"repeat"`
}

// Files returns the sample manifest.
func Files() ([]File, error) {
	var m struct {
		Files []File `json:"files"`
	}
	if err := json.Unmarshal(manifest, &m); err != nil {
		return nil, err
	}
	return m.Files, nil
}

// Body returns the bytes written for a sample file.
func (f File) Body() []byte {
	return []byte(strings.Repeat(f.Content, max(1, f.Repeat)))
}

// ModTime returns the file's modification time relative to now.
func (f File) ModTime(now time.Time) (time.Time, error) {
	if f.Modified == "" {
		return now.Add(-time.Duration(f.MinutesAgo) * time.Minute), nil
	}
	return time.Parse(time.RFC3339, f.Modified)
}

// Write creates the sample files in dir (which must not already contain
// files, so a typo can't scribble over a real folder).
func Write(dir string, now time.Time) (int, error) {
	files, err := Files()
	if err != nil {
		return 0, err
	}
	if des, err := os.ReadDir(dir); err == nil && len(des) > 0 {
		return 0, fmt.Errorf("%s is not empty; give make-sample a new folder", dir)
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return 0, err
	}
	for _, f := range files {
		p := filepath.Join(dir, f.Name)
		if err := os.WriteFile(p, f.Body(), 0o644); err != nil {
			return 0, err
		}
		t, err := f.ModTime(now)
		if err != nil {
			return 0, fmt.Errorf("%s: %w", f.Name, err)
		}
		if err := os.Chtimes(p, t, t); err != nil {
			return 0, err
		}
	}
	return len(files), nil
}
