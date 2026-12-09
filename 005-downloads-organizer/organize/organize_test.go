package organize

import (
	"strings"
	"testing"
	"time"
)

var ist = time.FixedZone("IST", 5*3600+1800)

func at(s string) time.Time {
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		panic(err)
	}
	return t
}

func TestCategorize(t *testing.T) {
	cases := map[string]string{
		"photo.JPG":              CatImages,
		"clip.mkv":               CatVideos,
		"song.flac":              CatAudio,
		"notes.pdf":              CatDocuments,
		"data.csv":               CatSpreadsheets,
		"deck.pptx":              CatPresentations,
		"book.epub":              CatEbooks,
		"backup.tar.gz":          CatArchives,
		"BACKUP.TAR.XZ":          CatArchives,
		"setup.exe":              CatInstallers,
		"app.AppImage":           CatInstallers,
		"main.go":                CatCode,
		"Inter.woff2":            CatFonts,
		"linux.torrent":          CatTorrents,
		"README":                 CatOther,
		"weird.xyz":              CatOther,
		"trailing.":              CatOther,
		"segment.ts":             CatVideos,
		"archive.version.1.2.gz": CatArchives,
	}
	for name, want := range cases {
		if got := Categorize(name); got != want {
			t.Errorf("Categorize(%q) = %s, want %s", name, got, want)
		}
	}
}

func TestSplitExt(t *testing.T) {
	cases := [][3]string{
		{"a.tar.gz", "a", ".tar.gz"},
		{"photo.jpg", "photo", ".jpg"},
		{".bashrc", ".bashrc", ""},
		{"noext", "noext", ""},
		{"v1.2.zip", "v1.2", ".zip"},
		{".tar.gz", ".tar", ".gz"}, // whole name is the "extension": not compound
	}
	for _, c := range cases {
		b, e := SplitExt(c[0])
		if b != c[1] || e != c[2] {
			t.Errorf("SplitExt(%q) = %q,%q want %q,%q", c[0], b, e, c[1], c[2])
		}
	}
}

func TestHasCopyMarker(t *testing.T) {
	yes := []string{"a (1).pdf", "a(2).pdf", "a - Copy.pdf", "a - Copy (3).pdf", "a copy.pdf", "a copy 2.pdf", "a_copy.txt", "x (12).tar.gz", "a-copy.pdf", "A COPY.PDF"}
	no := []string{"a.pdf", "copy.pdf", "a (draft).pdf", "photocopy.pdf", "2026 (1)x.pdf", "copy 2.pdf", " copy.pdf", "a ().pdf", "a (x1).pdf", "copy"}
	for _, n := range yes {
		if !HasCopyMarker(n) {
			t.Errorf("HasCopyMarker(%q) = false", n)
		}
	}
	for _, n := range no {
		if HasCopyMarker(n) {
			t.Errorf("HasCopyMarker(%q) = true", n)
		}
	}
}

func find(p Plan, from string) Action {
	for _, a := range p.Actions {
		if a.From == from {
			return a
		}
	}
	return Action{}
}

func TestDuplicatesKeepCleanNameThenOldest(t *testing.T) {
	entries := []Entry{
		// The "(1)" copy is older, but the clean name still wins.
		{Name: "offer (1).pdf", Size: 10, Hash: "h1", ModTime: at("2026-10-01T10:00:00Z")},
		{Name: "offer.pdf", Size: 10, Hash: "h1", ModTime: at("2026-10-02T10:00:00Z")},
		{Name: "offer (2).pdf", Size: 10, Hash: "h1", ModTime: at("2026-10-03T10:00:00Z")},
		// No clean name: the oldest wins.
		{Name: "b (3).png", Size: 5, Hash: "h2", ModTime: at("2026-10-05T10:00:00Z")},
		{Name: "b (2).png", Size: 5, Hash: "h2", ModTime: at("2026-10-04T10:00:00Z")},
		// Same hash string but different size is not a duplicate.
		{Name: "c.txt", Size: 7, Hash: "h1", ModTime: at("2026-10-01T10:00:00Z")},
	}
	p := Build(entries, Options{Location: ist}, nil)
	if a := find(p, "offer.pdf"); a.Kind != KindMove || a.To != "Documents/offer.pdf" {
		t.Errorf("keeper: %+v", a)
	}
	for _, n := range []string{"offer (1).pdf", "offer (2).pdf"} {
		if a := find(p, n); a.Kind != KindDuplicate || a.DuplicateOf != "offer.pdf" || a.To != "Duplicates/"+n {
			t.Errorf("%s: %+v", n, a)
		}
	}
	if a := find(p, "b (2).png"); a.Kind != KindMove {
		t.Errorf("oldest should be kept: %+v", a)
	}
	if a := find(p, "b (3).png"); a.DuplicateOf != "b (2).png" {
		t.Errorf("b (3): %+v", a)
	}
	if a := find(p, "c.txt"); a.Kind != KindMove {
		t.Errorf("c.txt: %+v", a)
	}
	if p.Duplicates != 3 || p.ReclaimableBytes != 25 || p.Moves != 3 {
		t.Errorf("totals: dup=%d bytes=%d moves=%d", p.Duplicates, p.ReclaimableBytes, p.Moves)
	}
}

func TestKeepDuplicatesOption(t *testing.T) {
	entries := []Entry{
		{Name: "a.jpg", Size: 1, Hash: "x"},
		{Name: "a (1).jpg", Size: 1, Hash: "x"},
	}
	p := Build(entries, Options{KeepDuplicates: true, Location: ist}, nil)
	if p.Duplicates != 0 || p.Moves != 2 {
		t.Fatalf("%+v", p)
	}
}

func TestSkips(t *testing.T) {
	now := at("2026-12-09T12:00:00Z")
	entries := []Entry{
		{Name: "movie.mkv.crdownload", ModTime: now.Add(-time.Hour)},
		{Name: "big.iso.part", ModTime: now.Add(-time.Hour)},
		{Name: ".hidden", ModTime: now.Add(-time.Hour)},
		{Name: "Thumbs.db", ModTime: now.Add(-time.Hour)},
		{Name: "~$report.docx", ModTime: now.Add(-time.Hour)},
		{Name: UndoLogPrefix + "20261201-101010.json", ModTime: now.Add(-time.Hour)},
		{Name: "just-now.pdf", ModTime: now.Add(-2 * time.Minute)},
		{Name: "old.pdf", ModTime: now.Add(-10 * time.Minute)},
	}
	p := Build(entries, Options{Now: now, MinAge: 5 * time.Minute, Location: ist}, nil)
	if p.Skipped != 7 || p.Moves != 1 {
		t.Fatalf("skipped=%d moves=%d: %+v", p.Skipped, p.Moves, p.Actions)
	}
	if r := find(p, "just-now.pdf").Reason; r != "modified in the last 5 minutes" {
		t.Errorf("reason %q", r)
	}
	if r := find(p, "movie.mkv.crdownload").Reason; r != "unfinished download" {
		t.Errorf("reason %q", r)
	}
	// Skips are listed after moves.
	if p.Actions[0].From != "old.pdf" {
		t.Errorf("first action %+v", p.Actions[0])
	}
}

func TestLayouts(t *testing.T) {
	// 2026-11-30 20:00 UTC is already 1 December in India.
	e := []Entry{{Name: "pic.png", ModTime: at("2026-11-30T20:00:00Z")}}
	cases := map[Layout]string{
		LayoutType:      "Images/pic.png",
		LayoutTypeMonth: "Images/2026-12/pic.png",
		LayoutMonth:     "2026-12/pic.png",
	}
	for l, want := range cases {
		if got := Build(e, Options{Layout: l, Location: ist}, nil).Actions[0].To; got != want {
			t.Errorf("%s: %s, want %s", l, got, want)
		}
	}
	if got := Build(e, Options{Layout: LayoutMonth, Location: time.UTC}, nil).Actions[0].To; got != "2026-11/pic.png" {
		t.Errorf("UTC month: %s", got)
	}
	if _, ok := ParseLayout("by-size"); ok {
		t.Error("bad layout accepted")
	}
}

type fakeExisting map[string]string // rel path → hash

func (f fakeExisting) Exists(rel string) bool { _, ok := f[rel]; return ok }
func (f fakeExisting) SameContent(rel string, e Entry) bool {
	return f[rel] != "" && f[rel] == e.Hash
}

func TestCollisionsAndExistingFiles(t *testing.T) {
	existing := fakeExisting{
		"Documents/report.pdf":     "old-report",
		"Documents/report (1).pdf": "older-report",
		"Images/same.jpg":          "same-hash",
	}
	entries := []Entry{
		{Name: "report.pdf", Size: 3, Hash: "new-report"},
		{Name: "same.jpg", Size: 4, Hash: "same-hash"},
		{Name: "Notes.txt", Size: 1},
		{Name: "notes.txt", Size: 2},
		{Name: "backup.tar.gz", Size: 1},
	}
	existing["Archives/backup.tar.gz"] = "other"
	p := Build(entries, Options{Location: ist}, existing)
	if a := find(p, "report.pdf"); a.To != "Documents/report (2).pdf" || !strings.Contains(a.Reason, "already taken") {
		t.Errorf("report: %+v", a)
	}
	if a := find(p, "same.jpg"); a.Kind != KindDuplicate || a.DuplicateOf != "Images/same.jpg" {
		t.Errorf("same.jpg: %+v", a)
	}
	// Case-insensitive file systems (Windows, macOS) can't hold both.
	if a, b := find(p, "Notes.txt"), find(p, "notes.txt"); a.To != "Documents/Notes.txt" || b.To != "Documents/notes (1).txt" {
		t.Errorf("case collision: %s, %s", a.To, b.To)
	}
	if a := find(p, "backup.tar.gz"); a.To != "Archives/backup (1).tar.gz" {
		t.Errorf("compound ext rename: %s", a.To)
	}
}

func TestCleanNameWinsCollisionAgainstCopy(t *testing.T) {
	// Different content, so both are filed in Documents; the clean name must
	// get the clean slot even though "a (1).pdf" sorts first.
	entries := []Entry{
		{Name: "a (1).pdf", Size: 1},
		{Name: "a.pdf", Size: 2},
	}
	existing := fakeExisting{"Documents/a (1).pdf": "x"}
	p := Build(entries, Options{Location: ist}, existing)
	if find(p, "a.pdf").To != "Documents/a.pdf" || find(p, "a (1).pdf").To != "Documents/a (1) (1).pdf" {
		t.Errorf("%+v", p.Actions)
	}
}

func TestDeterministicRegardlessOfInputOrder(t *testing.T) {
	a := []Entry{
		{Name: "x.pdf", Size: 1, Hash: "h"}, {Name: "x (1).pdf", Size: 1, Hash: "h"},
		{Name: "X.PDF", Size: 9}, {Name: "y.png", Size: 3},
	}
	b := []Entry{a[3], a[2], a[1], a[0]}
	pa, pb := Build(a, Options{Location: ist}, nil), Build(b, Options{Location: ist}, nil)
	for i := range pa.Actions {
		if pa.Actions[i] != pb.Actions[i] {
			t.Fatalf("differ at %d: %+v vs %+v", i, pa.Actions[i], pb.Actions[i])
		}
	}
}

func TestHumanBytes(t *testing.T) {
	cases := map[int64]string{0: "0 B", 1023: "1023 B", 1024: "1.0 KB", 1536: "1.5 KB", 5 << 30: "5.0 GB"}
	for n, want := range cases {
		if got := HumanBytes(n); got != want {
			t.Errorf("HumanBytes(%d) = %s, want %s", n, got, want)
		}
	}
}
