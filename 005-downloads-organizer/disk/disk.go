// Package disk connects the pure planner in package organize to a real
// folder: it scans files, hashes only the ones that could be duplicates,
// applies a plan with an undo log, and reverses a plan from that log.
package disk

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/shishirashree/daily-builds/005-downloads-organizer/organize"
)

// Scan lists the regular files directly inside dir (it does not recurse:
// sub-folders are things you already organized). Files that share a size
// with another file are hashed so the planner can spot duplicates; files
// with a unique size cannot be duplicates and are never read.
func Scan(dir string) ([]organize.Entry, error) {
	des, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	var entries []organize.Entry
	bySize := map[int64][]int{}
	for _, de := range des {
		if !de.Type().IsRegular() { // directories, symlinks, sockets…
			continue
		}
		info, err := de.Info()
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) { // vanished mid-scan
				continue
			}
			return nil, err
		}
		bySize[info.Size()] = append(bySize[info.Size()], len(entries))
		entries = append(entries, organize.Entry{Name: de.Name(), Size: info.Size(), ModTime: info.ModTime()})
	}
	for _, idx := range bySize {
		if len(idx) < 2 {
			continue
		}
		for _, i := range idx {
			h, err := HashFile(filepath.Join(dir, entries[i].Name))
			if err != nil {
				return nil, err
			}
			entries[i].Hash = h
		}
	}
	return entries, nil
}

// HashFile returns the hex SHA-256 of a file's contents.
func HashFile(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// Existing implements organize.Existing for files already on disk under Dir.
type Existing struct{ Dir string }

func (x Existing) Exists(rel string) bool {
	_, err := os.Lstat(filepath.Join(x.Dir, filepath.FromSlash(rel)))
	return err == nil
}

func (x Existing) SameContent(rel string, e organize.Entry) bool {
	info, err := os.Stat(filepath.Join(x.Dir, filepath.FromSlash(rel)))
	if err != nil || !info.Mode().IsRegular() || info.Size() != e.Size {
		return false
	}
	a, err := HashFile(filepath.Join(x.Dir, filepath.FromSlash(rel)))
	if err != nil {
		return false
	}
	b := e.Hash
	if b == "" {
		if b, err = HashFile(filepath.Join(x.Dir, e.Name)); err != nil {
			return false
		}
	}
	return a == b
}

// Move is one completed rename, recorded so it can be undone.
type Move struct {
	From string `json:"from"`
	To   string `json:"to"`
}

// UndoLog is written next to the organized files after every apply.
type UndoLog struct {
	Version     int       `json:"version"`
	Dir         string    `json:"dir"`
	AppliedAt   time.Time `json:"appliedAt"`
	Moves       []Move    `json:"moves"`
	CreatedDirs []string  `json:"createdDirs"`
}

// Apply performs every move/duplicate action in plan inside dir and writes an
// undo log. It never overwrites: if a destination appeared since planning,
// that file is left where it was and reported in the returned errors. The
// log is written even if some moves fail, so what did happen can be undone.
func Apply(dir string, plan organize.Plan, now time.Time) (logPath string, done int, problems []error, err error) {
	abs, err := filepath.Abs(dir)
	if err != nil {
		return "", 0, nil, err
	}
	log := UndoLog{Version: 1, Dir: abs, AppliedAt: now}
	created := map[string]bool{}
	for _, a := range plan.Actions {
		if a.Kind != organize.KindMove && a.Kind != organize.KindDuplicate {
			continue
		}
		from := filepath.Join(abs, filepath.FromSlash(a.From))
		to := filepath.Join(abs, filepath.FromSlash(a.To))
		if err := mkdirAllRecord(abs, filepath.Dir(to), created); err != nil {
			problems = append(problems, fmt.Errorf("%s: %w", a.From, err))
			continue
		}
		if _, err := os.Lstat(to); err == nil {
			problems = append(problems, fmt.Errorf("%s: %s already exists, left in place", a.From, a.To))
			continue
		}
		if err := os.Rename(from, to); err != nil {
			problems = append(problems, fmt.Errorf("%s: %w", a.From, err))
			continue
		}
		log.Moves = append(log.Moves, Move{From: a.From, To: a.To})
	}
	for d := range created {
		log.CreatedDirs = append(log.CreatedDirs, d)
	}
	sort.Strings(log.CreatedDirs)
	if len(log.Moves) == 0 {
		return "", 0, problems, nil
	}
	logPath = filepath.Join(abs, organize.UndoLogPrefix+now.Format("20060102-150405")+".json")
	for n := 1; ; n++ { // two applies in the same second
		if _, err := os.Lstat(logPath); errors.Is(err, fs.ErrNotExist) {
			break
		}
		logPath = filepath.Join(abs, fmt.Sprintf("%s%s-%d.json", organize.UndoLogPrefix, now.Format("20060102-150405"), n))
	}
	data, _ := json.MarshalIndent(log, "", "  ")
	if err := os.WriteFile(logPath, append(data, '\n'), 0o644); err != nil {
		return "", len(log.Moves), problems, fmt.Errorf("moved %d files but could not write undo log: %w", len(log.Moves), err)
	}
	return logPath, len(log.Moves), problems, nil
}

// mkdirAllRecord creates dir and any missing parents below root, recording
// each one it created (relative, slash-separated) so undo can remove it.
func mkdirAllRecord(root, dir string, created map[string]bool) error {
	rel, err := filepath.Rel(root, dir)
	if err != nil || rel == "." {
		return err
	}
	cur := root
	for _, part := range strings.Split(rel, string(filepath.Separator)) {
		cur = filepath.Join(cur, part)
		info, err := os.Stat(cur)
		if err == nil {
			if !info.IsDir() {
				return fmt.Errorf("%s exists and is not a folder", cur)
			}
			continue
		}
		if err := os.Mkdir(cur, 0o755); err != nil {
			return err
		}
		r, _ := filepath.Rel(root, cur)
		created[filepath.ToSlash(r)] = true
	}
	return nil
}

// ReadLog loads an undo log.
func ReadLog(path string) (UndoLog, error) {
	var l UndoLog
	data, err := os.ReadFile(path)
	if err != nil {
		return l, err
	}
	if err := json.Unmarshal(data, &l); err != nil {
		return l, fmt.Errorf("%s is not a tidy undo log: %w", path, err)
	}
	if l.Version != 1 || l.Dir == "" {
		return l, fmt.Errorf("%s is not a tidy undo log (missing version/dir)", path)
	}
	return l, nil
}

// Undo moves every file in the log back, newest move first. A file is left
// alone (and reported) if it is no longer where tidy put it, or if something
// new now occupies its original name. Folders tidy created are removed if
// they are empty afterwards. The log is deleted only if everything was undone.
func Undo(logPath string) (restored int, problems []error, err error) {
	l, err := ReadLog(logPath)
	if err != nil {
		return 0, nil, err
	}
	for i := len(l.Moves) - 1; i >= 0; i-- {
		m := l.Moves[i]
		if !safeRel(m.From) || !safeRel(m.To) {
			problems = append(problems, fmt.Errorf("refusing unsafe path in log: %q → %q", m.To, m.From))
			continue
		}
		from := filepath.Join(l.Dir, filepath.FromSlash(m.From))
		to := filepath.Join(l.Dir, filepath.FromSlash(m.To))
		if _, err := os.Lstat(to); err != nil {
			problems = append(problems, fmt.Errorf("%s: no longer there, cannot restore %s", m.To, m.From))
			continue
		}
		if _, err := os.Lstat(from); err == nil {
			problems = append(problems, fmt.Errorf("%s: a new file now has that name, left %s where it is", m.From, m.To))
			continue
		}
		if err := os.Rename(to, from); err != nil {
			problems = append(problems, fmt.Errorf("%s: %w", m.To, err))
			continue
		}
		restored++
	}
	dirs := append([]string(nil), l.CreatedDirs...)
	sort.Slice(dirs, func(i, j int) bool { return len(dirs[i]) > len(dirs[j]) }) // deepest first
	for _, d := range dirs {
		if safeRel(d) {
			os.Remove(filepath.Join(l.Dir, filepath.FromSlash(d))) // fails harmlessly if not empty
		}
	}
	if len(problems) == 0 {
		os.Remove(logPath)
	}
	return restored, problems, nil
}

// safeRel rejects absolute paths and ".." so a tampered log cannot move files
// outside the organized folder.
func safeRel(p string) bool {
	if p == "" || strings.HasPrefix(p, "/") || filepath.IsAbs(p) {
		return false
	}
	for _, part := range strings.Split(p, "/") {
		if part == ".." || part == "" {
			return false
		}
	}
	return true
}

// LatestLog returns the newest undo log in dir.
func LatestLog(dir string) (string, error) {
	des, err := os.ReadDir(dir)
	if err != nil {
		return "", err
	}
	var logs []string
	for _, de := range des {
		if strings.HasPrefix(de.Name(), organize.UndoLogPrefix) && strings.HasSuffix(de.Name(), ".json") {
			logs = append(logs, de.Name())
		}
	}
	if len(logs) == 0 {
		return "", fmt.Errorf("no tidy undo log in %s", dir)
	}
	sort.Slice(logs, func(i, j int) bool { return logOrder(logs[i]) < logOrder(logs[j]) })
	return filepath.Join(dir, logs[len(logs)-1]), nil
}

// logOrder makes "…-150405-2.json" sort after "…-150405-1.json" and "…-150405.json".
func logOrder(name string) string {
	s := strings.TrimSuffix(strings.TrimPrefix(name, organize.UndoLogPrefix), ".json")
	n := 0
	if len(s) > 16 {
		fmt.Sscanf(s[16:], "%d", &n)
		s = s[:15]
	}
	return fmt.Sprintf("%s-%09d", s, n)
}
