package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/shishirashree/daily-builds/005-downloads-organizer/organize"
)

func tidy(t *testing.T, now time.Time, args ...string) (string, string, int) {
	t.Helper()
	var out, errb bytes.Buffer
	code := run(args, &out, &errb, now)
	return out.String(), errb.String(), code
}

func TestSampleEndToEnd(t *testing.T) {
	now := time.Now()
	dir := filepath.Join(t.TempDir(), "Downloads")
	if _, e, c := tidy(t, now, "make-sample", dir); c != 0 {
		t.Fatal(e)
	}
	if _, e, c := tidy(t, now, "make-sample", dir); c == 0 || !strings.Contains(e, "not empty") {
		t.Error("make-sample must refuse a non-empty folder")
	}

	out, _, c := tidy(t, now, "plan", dir)
	if c != 0 || !strings.Contains(out, "20 to file, 4 duplicates") || !strings.Contains(out, "3 left alone") {
		t.Fatalf("plan output:\n%s", out)
	}
	if !strings.Contains(out, "resume.pdf") || !strings.Contains(out, "Documents/resume (1).pdf") {
		t.Errorf("case collision not shown:\n%s", out)
	}

	out, _, _ = tidy(t, now, dir, "--json", "--layout", "type-month")
	var p organize.Plan
	if err := json.Unmarshal([]byte(out), &p); err != nil {
		t.Fatal(err)
	}
	if p.Moves != 20 || p.ByCategory["Images"] != 3 {
		t.Errorf("json plan: %+v", p)
	}

	out, e, c := tidy(t, now, "apply", dir)
	if c != 0 || !strings.Contains(out, "Moved 24 files") {
		t.Fatalf("apply: %s %s", out, e)
	}
	if _, err := os.Stat(filepath.Join(dir, "Duplicates", "Offer_Letter_Acme (2).pdf")); err != nil {
		t.Error(err)
	}
	out, e, c = tidy(t, now, "undo", dir)
	if c != 0 || !strings.Contains(out, "Restored 24 files") {
		t.Fatalf("undo: %s %s", out, e)
	}
	des, _ := os.ReadDir(dir)
	if len(des) != 27 {
		t.Errorf("after undo %d entries, want 27", len(des))
	}
}

func TestBadInput(t *testing.T) {
	now := time.Now()
	if _, e, c := tidy(t, now, "plan", t.TempDir(), "--layout", "size"); c != 2 || !strings.Contains(e, "unknown --layout") {
		t.Errorf("bad layout: %d %s", c, e)
	}
	if _, e, c := tidy(t, now, "plan", filepath.Join(t.TempDir(), "nope")); c != 1 || !strings.Contains(e, "not a folder") {
		t.Errorf("missing dir: %d %s", c, e)
	}
	if _, e, c := tidy(t, now, "plan", t.TempDir(), "extra"); c != 2 || !strings.Contains(e, "unexpected argument") {
		t.Errorf("extra arg: %d %s", c, e)
	}
	if _, e, c := tidy(t, now, "undo", t.TempDir()); c != 1 || !strings.Contains(e, "no tidy undo log") {
		t.Errorf("undo without log: %d %s", c, e)
	}
	if out, _, c := tidy(t, now, "apply", t.TempDir()); c != 0 || !strings.Contains(out, "already tidy") {
		t.Errorf("empty apply: %s", out)
	}
	if out, _, c := tidy(t, now, "--help"); c != 0 || !strings.Contains(out, "Usage") {
		t.Error("help")
	}
}
