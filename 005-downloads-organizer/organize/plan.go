package organize

import (
	"sort"
	"strconv"
	"strings"
	"time"
)

// UndoLogPrefix starts the name of every undo log tidy writes, so a later run
// never files its own logs away.
const UndoLogPrefix = ".tidy-undo-"

// Entry is one file in the folder being organized.
type Entry struct {
	Name    string    `json:"name"`
	Size    int64     `json:"size"`
	ModTime time.Time `json:"modTime"`
	// Hash is the content hash (hex SHA-256). It only needs to be set for
	// files whose size collides with another file's; an empty Hash means
	// "known to be unique".
	Hash string `json:"hash,omitempty"`
}

// Layout decides the folder structure files are sorted into.
type Layout string

const (
	LayoutType      Layout = "type"       // Images/photo.jpg
	LayoutTypeMonth Layout = "type-month" // Images/2026-11/photo.jpg
	LayoutMonth     Layout = "month"      // 2026-11/photo.jpg
)

// ParseLayout validates a layout name.
func ParseLayout(s string) (Layout, bool) {
	switch Layout(s) {
	case LayoutType, LayoutTypeMonth, LayoutMonth:
		return Layout(s), true
	}
	return "", false
}

// Options control planning.
type Options struct {
	Layout Layout
	// Location is the time zone used to bucket files by month.
	Location *time.Location
	// Now and MinAge skip files modified less than MinAge ago (a download
	// that is still being written, or a file you are using right now).
	Now    time.Time
	MinAge time.Duration
	// KeepDuplicates files duplicates into their category like any other
	// file instead of setting them aside in Duplicates/.
	KeepDuplicates bool
}

// Existing describes files already present under the target folder (for
// example an Images/ folder from an earlier run). The planner never moves a
// file onto an existing path.
type Existing interface {
	Exists(rel string) bool
	// SameContent reports whether the existing file at rel has exactly the
	// same bytes as entry e.
	SameContent(rel string, e Entry) bool
}

// NoExisting is an Existing with nothing in it.
type NoExisting struct{}

func (NoExisting) Exists(string) bool             { return false }
func (NoExisting) SameContent(string, Entry) bool { return false }

// Action kinds.
const (
	KindMove      = "move"
	KindDuplicate = "duplicate"
	KindSkip      = "skip"
)

// Action is one planned step. Paths are relative to the organized folder
// and always use forward slashes.
type Action struct {
	Kind        string `json:"kind"`
	From        string `json:"from"`
	To          string `json:"to,omitempty"`
	Category    string `json:"category,omitempty"`
	Size        int64  `json:"size"`
	DuplicateOf string `json:"duplicateOf,omitempty"`
	Reason      string `json:"reason,omitempty"`
}

// Plan is the full result of planning.
type Plan struct {
	Actions          []Action       `json:"actions"`
	Moves            int            `json:"moves"`
	Duplicates       int            `json:"duplicates"`
	Skipped          int            `json:"skipped"`
	ReclaimableBytes int64          `json:"reclaimableBytes"`
	ByCategory       map[string]int `json:"byCategory"`
}

// HasCopyMarker reports whether a name looks like a re-download or copy:
// "report (1).pdf", "report - Copy.pdf", "report copy 2.pdf".
func HasCopyMarker(name string) bool {
	base, _ := SplitExt(name)
	b := strings.ToLower(base)
	// "name (3)" — also covers "name - Copy (3)".
	if strings.HasSuffix(b, ")") {
		i := strings.LastIndexByte(b, '(')
		if i > 0 && i < len(b)-2 && allDigits(b[i+1:len(b)-1]) {
			return true
		}
	}
	// "name copy 2"
	if t := strings.TrimRight(b, "0123456789"); t != b && strings.HasSuffix(t, " ") {
		b = strings.TrimRight(t, " ")
		return strings.HasSuffix(b, "copy") && len(b) > 4 && isSpace(b[len(b)-5])
	}
	if !strings.HasSuffix(b, "copy") || len(b) == 4 {
		return false
	}
	// "name copy", "name - copy", "name-copy", "name_copy"
	c := b[len(b)-5]
	return c == '_' || c == '-' || isSpace(c) && strings.TrimRight(b[:len(b)-4], " \t") != ""
}

func allDigits(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return s != ""
}

func isSpace(c byte) bool { return c == ' ' || c == '\t' }

// keeperLess orders duplicate candidates: the first one is kept. Prefer a
// name without a copy marker, then the oldest file (the original download),
// then the shorter name, then alphabetical for determinism.
func keeperLess(a, b Entry) bool {
	am, bm := HasCopyMarker(a.Name), HasCopyMarker(b.Name)
	if am != bm {
		return !am
	}
	if !a.ModTime.Equal(b.ModTime) {
		return a.ModTime.Before(b.ModTime)
	}
	if len(a.Name) != len(b.Name) {
		return len(a.Name) < len(b.Name)
	}
	return a.Name < b.Name
}

// Build plans how to organize entries. It is deterministic: the same input
// always produces the same plan, regardless of input order.
func Build(entries []Entry, opt Options, existing Existing) Plan {
	if opt.Layout == "" {
		opt.Layout = LayoutType
	}
	if opt.Location == nil {
		opt.Location = time.Local
	}
	if existing == nil {
		existing = NoExisting{}
	}

	files := append([]Entry(nil), entries...)
	sort.Slice(files, func(i, j int) bool { return nameLess(files[i].Name, files[j].Name) })

	plan := Plan{ByCategory: map[string]int{}}
	var candidates []Entry
	for _, e := range files {
		if r := skipReason(e.Name); r != "" {
			plan.Actions = append(plan.Actions, Action{Kind: KindSkip, From: e.Name, Size: e.Size, Reason: r})
			continue
		}
		if opt.MinAge > 0 && !opt.Now.IsZero() && opt.Now.Sub(e.ModTime) < opt.MinAge {
			plan.Actions = append(plan.Actions, Action{Kind: KindSkip, From: e.Name, Size: e.Size,
				Reason: "modified in the last " + humanDuration(opt.MinAge)})
			continue
		}
		candidates = append(candidates, e)
	}

	// Group identical files: same size and same (non-empty) hash.
	dupOf := map[string]string{} // name → name of the kept copy
	if !opt.KeepDuplicates {
		groups := map[string][]Entry{}
		for _, e := range candidates {
			if e.Hash == "" {
				continue
			}
			k := strconv.FormatInt(e.Size, 10) + ":" + e.Hash
			groups[k] = append(groups[k], e)
		}
		for _, g := range groups {
			if len(g) < 2 {
				continue
			}
			sort.Slice(g, func(i, j int) bool { return keeperLess(g[i], g[j]) })
			for _, d := range g[1:] {
				dupOf[d.Name] = g[0].Name
			}
		}
	}

	// Keepers first so that, on a name collision, the original gets the clean
	// name and copies get the numbered one.
	sort.SliceStable(candidates, func(i, j int) bool {
		ci, cj := HasCopyMarker(candidates[i].Name), HasCopyMarker(candidates[j].Name)
		if ci != cj {
			return !ci
		}
		return nameLess(candidates[i].Name, candidates[j].Name)
	})

	taken := map[string]bool{} // lower-cased planned destinations
	free := func(rel string) bool {
		return !taken[strings.ToLower(rel)] && !existing.Exists(rel)
	}
	var moves []Action
	for _, e := range candidates {
		if keeper, ok := dupOf[e.Name]; ok {
			to := uniquePath(DuplicatesDir, e.Name, free)
			taken[strings.ToLower(to)] = true
			moves = append(moves, Action{Kind: KindDuplicate, From: e.Name, To: to, Category: DuplicatesDir,
				Size: e.Size, DuplicateOf: keeper})
			continue
		}
		cat := Categorize(e.Name)
		dir := targetDir(opt.Layout, cat, e.ModTime.In(opt.Location))
		direct := dir + "/" + e.Name
		if existing.Exists(direct) && existing.SameContent(direct, e) {
			// Already filed by an earlier run: this is a copy of it.
			to := uniquePath(DuplicatesDir, e.Name, free)
			taken[strings.ToLower(to)] = true
			moves = append(moves, Action{Kind: KindDuplicate, From: e.Name, To: to, Category: DuplicatesDir,
				Size: e.Size, DuplicateOf: direct})
			continue
		}
		to := uniquePath(dir, e.Name, free)
		taken[strings.ToLower(to)] = true
		a := Action{Kind: KindMove, From: e.Name, To: to, Category: cat, Size: e.Size}
		if to != direct {
			a.Reason = "renamed: " + direct + " already taken"
		}
		moves = append(moves, a)
	}
	sort.SliceStable(moves, func(i, j int) bool { return nameLess(moves[i].From, moves[j].From) })

	plan.Actions = append(moves, plan.Actions...)
	for _, a := range plan.Actions {
		switch a.Kind {
		case KindMove:
			plan.Moves++
			plan.ByCategory[a.Category]++
		case KindDuplicate:
			plan.Duplicates++
			plan.ReclaimableBytes += a.Size
		case KindSkip:
			plan.Skipped++
		}
	}
	return plan
}

// nameLess sorts case-insensitively, like a file manager, with a
// case-sensitive tie-break so the order is still total.
func nameLess(a, b string) bool {
	la, lb := strings.ToLower(a), strings.ToLower(b)
	if la != lb {
		return la < lb
	}
	return a < b
}

func targetDir(l Layout, cat string, t time.Time) string {
	month := t.Format("2006-01")
	switch l {
	case LayoutTypeMonth:
		return cat + "/" + month
	case LayoutMonth:
		return month
	}
	return cat
}

// uniquePath returns dir/name, or dir/"name (n).ext" with the smallest n ≥ 1
// for which free reports true.
func uniquePath(dir, name string, free func(string) bool) string {
	p := dir + "/" + name
	if free(p) {
		return p
	}
	base, ext := SplitExt(name)
	for n := 1; ; n++ {
		p = dir + "/" + base + " (" + strconv.Itoa(n) + ")" + ext
		if free(p) {
			return p
		}
	}
}

func humanDuration(d time.Duration) string {
	switch {
	case d%(24*time.Hour) == 0:
		return plural(int(d/(24*time.Hour)), "day")
	case d%time.Hour == 0:
		return plural(int(d/time.Hour), "hour")
	case d%time.Minute == 0:
		return plural(int(d/time.Minute), "minute")
	}
	return d.String()
}

func plural(n int, unit string) string {
	if n == 1 {
		return "1 " + unit
	}
	return strconv.Itoa(n) + " " + unit + "s"
}

// HumanBytes formats a byte count as "12.4 MB" (base 1024, like file managers).
func HumanBytes(n int64) string {
	units := []string{"B", "KB", "MB", "GB", "TB"}
	f := float64(n)
	i := 0
	for f >= 1024 && i < len(units)-1 {
		f /= 1024
		i++
	}
	if i == 0 {
		return strconv.FormatInt(n, 10) + " B"
	}
	return strconv.FormatFloat(f, 'f', 1, 64) + " " + units[i]
}
