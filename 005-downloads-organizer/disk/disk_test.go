package disk

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/shishirashree/daily-builds/005-downloads-organizer/organize"
)

func write(t *testing.T, dir, name, body string) {
	t.Helper()
	p := filepath.Join(dir, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-time.Hour)
	os.Chtimes(p, old, old)
}

func read(t *testing.T, dir, name string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(name)))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func exists(dir, name string) bool {
	_, err := os.Lstat(filepath.Join(dir, filepath.FromSlash(name)))
	return err == nil
}

func TestScanHashesOnlySizeCollisions(t *testing.T) {
	dir := t.TempDir()
	write(t, dir, "a.txt", "same")
	write(t, dir, "b.txt", "same")
	write(t, dir, "c.txt", "diff")
	write(t, dir, "unique.txt", "longer content")
	write(t, dir, "sub/inner.txt", "ignored")
	os.Symlink(filepath.Join(dir, "a.txt"), filepath.Join(dir, "link.txt"))
	es, err := Scan(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(es) != 4 {
		t.Fatalf("got %d entries: %+v", len(es), es)
	}
	hashes := map[string]string{}
	for _, e := range es {
		hashes[e.Name] = e.Hash
	}
	if hashes["a.txt"] == "" || hashes["a.txt"] != hashes["b.txt"] || hashes["a.txt"] == hashes["c.txt"] {
		t.Errorf("hashes: %v", hashes)
	}
	if hashes["unique.txt"] != "" {
		t.Error("unique-size file should not be read")
	}
}

func TestApplyThenUndoRoundTrip(t *testing.T) {
	dir := t.TempDir()
	write(t, dir, "photo.jpg", "img")
	write(t, dir, "photo (1).jpg", "img")
	write(t, dir, "doc.pdf", "pdf!")
	write(t, dir, "Documents/doc.pdf", "an older, different doc")
	write(t, dir, "x.crdownload", "partial")

	es, _ := Scan(dir)
	plan := organize.Build(es, organize.Options{}, Existing{Dir: dir})
	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	logPath, done, problems, err := Apply(dir, plan, now)
	if err != nil || len(problems) > 0 {
		t.Fatal(err, problems)
	}
	if done != 3 || !strings.HasSuffix(logPath, ".tidy-undo-20261209-100000.json") {
		t.Fatalf("done=%d log=%s", done, logPath)
	}
	if read(t, dir, "Images/photo.jpg") != "img" || read(t, dir, "Duplicates/photo (1).jpg") != "img" {
		t.Error("photo not moved")
	}
	if read(t, dir, "Documents/doc (1).pdf") != "pdf!" || read(t, dir, "Documents/doc.pdf") != "an older, different doc" {
		t.Error("existing file overwritten or new file misplaced")
	}
	if !exists(dir, "x.crdownload") {
		t.Error("partial download moved")
	}

	// A second plan must not file the undo log or re-file anything.
	es2, _ := Scan(dir)
	p2 := organize.Build(es2, organize.Options{}, Existing{Dir: dir})
	if p2.Moves+p2.Duplicates != 0 {
		t.Errorf("second run would move: %+v", p2.Actions)
	}

	got, ok := LatestLog(dir)
	if ok != nil || got != logPath {
		t.Fatalf("LatestLog = %s, %v", got, ok)
	}
	restored, problems, err := Undo(logPath)
	if err != nil || len(problems) > 0 || restored != 3 {
		t.Fatal(restored, problems, err)
	}
	for _, n := range []string{"photo.jpg", "photo (1).jpg", "doc.pdf", "Documents/doc.pdf"} {
		if !exists(dir, n) {
			t.Errorf("%s not restored", n)
		}
	}
	for _, n := range []string{"Images", "Duplicates", filepath.Base(logPath)} {
		if exists(dir, n) {
			t.Errorf("%s should be gone after undo", n)
		}
	}
	if !exists(dir, "Documents") {
		t.Error("pre-existing Documents folder removed")
	}
}

func TestApplyDuplicateOfAlreadyFiledFile(t *testing.T) {
	dir := t.TempDir()
	write(t, dir, "Images/cat.jpg", "meow")
	write(t, dir, "cat.jpg", "meow")
	es, _ := Scan(dir)
	if es[0].Hash != "" {
		t.Fatal("unique size at top level should not be hashed by Scan")
	}
	plan := organize.Build(es, organize.Options{}, Existing{Dir: dir})
	if plan.Actions[0].Kind != organize.KindDuplicate || plan.Actions[0].DuplicateOf != "Images/cat.jpg" {
		t.Fatalf("%+v", plan.Actions)
	}
}

func TestApplyNeverOverwritesFileThatAppearedAfterPlanning(t *testing.T) {
	dir := t.TempDir()
	write(t, dir, "a.pdf", "mine")
	es, _ := Scan(dir)
	plan := organize.Build(es, organize.Options{}, Existing{Dir: dir})
	write(t, dir, "Documents/a.pdf", "appeared later")
	_, done, problems, err := Apply(dir, plan, time.Now())
	if err != nil || done != 0 || len(problems) != 1 {
		t.Fatal(done, problems, err)
	}
	if read(t, dir, "Documents/a.pdf") != "appeared later" || read(t, dir, "a.pdf") != "mine" {
		t.Error("file overwritten")
	}
}

func TestUndoSkipsConflictsAndKeepsLog(t *testing.T) {
	dir := t.TempDir()
	write(t, dir, "a.pdf", "1")
	write(t, dir, "b.png", "22")
	es, _ := Scan(dir)
	plan := organize.Build(es, organize.Options{}, Existing{Dir: dir})
	logPath, _, _, err := Apply(dir, plan, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	write(t, dir, "a.pdf", "a new download with the same name")
	os.Remove(filepath.Join(dir, "Images", "b.png")) // user deleted it
	restored, problems, err := Undo(logPath)
	if err != nil || restored != 0 || len(problems) != 2 {
		t.Fatal(restored, problems, err)
	}
	if read(t, dir, "a.pdf") != "a new download with the same name" || read(t, dir, "Documents/a.pdf") != "1" {
		t.Error("undo clobbered a newer file")
	}
	if !exists(dir, filepath.Base(logPath)) {
		t.Error("log removed despite problems")
	}
	if exists(dir, "Images") {
		t.Error("empty Images folder should be removed")
	}
}

func TestUndoRejectsTamperedLog(t *testing.T) {
	dir := t.TempDir()
	write(t, dir, "x/evil.txt", "e")
	logPath := filepath.Join(dir, ".tidy-undo-x.json")
	os.WriteFile(logPath, []byte(`{"version":1,"dir":"`+filepath.ToSlash(dir)+`","moves":[{"from":"../escaped.txt","to":"x/evil.txt"}]}`), 0o644)
	_, problems, err := Undo(logPath)
	if err != nil || len(problems) != 1 || !exists(dir, "x/evil.txt") {
		t.Fatal(problems, err)
	}
	os.WriteFile(logPath, []byte(`{"hello":1}`), 0o644)
	if _, _, err := Undo(logPath); err == nil {
		t.Error("non-log accepted")
	}
}

func TestLatestLogOrdering(t *testing.T) {
	dir := t.TempDir()
	for _, n := range []string{".tidy-undo-20261209-100000.json", ".tidy-undo-20261209-100000-2.json", ".tidy-undo-20261209-100000-10.json", ".tidy-undo-20261101-235959.json"} {
		write(t, dir, n, "{}")
	}
	got, err := LatestLog(dir)
	if err != nil || filepath.Base(got) != ".tidy-undo-20261209-100000-10.json" {
		t.Fatal(got, err)
	}
	if _, err := LatestLog(t.TempDir()); err == nil {
		t.Error("expected error for folder with no logs")
	}
}
