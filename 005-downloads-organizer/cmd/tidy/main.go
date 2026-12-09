// Command tidy organizes a messy Downloads folder: it files every loose file
// into a category folder, sets byte-identical duplicates aside, previews
// everything before touching a file, and can undo a run from its log.
package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/shishirashree/daily-builds/005-downloads-organizer/disk"
	"github.com/shishirashree/daily-builds/005-downloads-organizer/organize"
	"github.com/shishirashree/daily-builds/005-downloads-organizer/samples"
)

const usage = `tidy — organize a messy Downloads folder, safely.

Usage:
  tidy [plan] [DIR] [flags]   preview what would happen (default; changes nothing)
  tidy apply  [DIR] [flags]   do it, and write an undo log into DIR
  tidy undo   [DIR | LOG]     put everything back using the newest (or given) undo log
  tidy make-sample DIR        create a sample messy folder to try tidy on

DIR defaults to ~/Downloads.

Flags (plan/apply):
  --layout type|type-month|month   folder structure (default "type")
                                   type:        Images/photo.jpg
                                   type-month:  Images/2026-11/photo.jpg
                                   month:       2026-11/photo.jpg
  --min-age DURATION   skip files modified more recently than this (default 5m;
                       0 to include everything) — protects in-progress downloads
  --keep-dupes         file duplicates normally instead of into Duplicates/
  --json               print the plan as JSON
`

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr, time.Now()))
}

func run(args []string, stdout, stderr io.Writer, now time.Time) int {
	cmd := "plan"
	if len(args) > 0 {
		switch args[0] {
		case "plan", "apply", "undo", "make-sample":
			cmd, args = args[0], args[1:]
		case "-h", "--help", "help":
			fmt.Fprint(stdout, usage)
			return 0
		}
	}
	switch cmd {
	case "undo":
		return runUndo(args, stdout, stderr)
	case "make-sample":
		if len(args) != 1 {
			fmt.Fprintln(stderr, "usage: tidy make-sample DIR")
			return 2
		}
		n, err := samples.Write(args[0], now)
		if err != nil {
			fmt.Fprintln(stderr, "tidy:", err)
			return 1
		}
		fmt.Fprintf(stdout, "Created %d sample files in %s\nTry: tidy plan %s\n", n, args[0], args[0])
		return 0
	}

	fl := flag.NewFlagSet("tidy "+cmd, flag.ContinueOnError)
	fl.SetOutput(stderr)
	fl.Usage = func() { fmt.Fprint(stderr, usage) }
	layout := fl.String("layout", "type", "")
	minAge := fl.Duration("min-age", 5*time.Minute, "")
	keepDupes := fl.Bool("keep-dupes", false, "")
	asJSON := fl.Bool("json", false, "")
	dir, err := parseWithDir(fl, args)
	if err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		fmt.Fprintln(stderr, "tidy:", err)
		return 2
	}
	l, ok := organize.ParseLayout(*layout)
	if !ok {
		fmt.Fprintf(stderr, "tidy: unknown --layout %q (use type, type-month or month)\n", *layout)
		return 2
	}
	if *minAge < 0 {
		fmt.Fprintln(stderr, "tidy: --min-age cannot be negative")
		return 2
	}
	if info, err := os.Stat(dir); err != nil || !info.IsDir() {
		fmt.Fprintf(stderr, "tidy: %s is not a folder\n", dir)
		return 1
	}

	entries, err := disk.Scan(dir)
	if err != nil {
		fmt.Fprintln(stderr, "tidy:", err)
		return 1
	}
	plan := organize.Build(entries, organize.Options{
		Layout: l, Location: time.Local, Now: now, MinAge: *minAge, KeepDuplicates: *keepDupes,
	}, disk.Existing{Dir: dir})

	if *asJSON {
		enc := json.NewEncoder(stdout)
		enc.SetIndent("", "  ")
		enc.Encode(plan)
	} else {
		printPlan(stdout, dir, plan, cmd == "plan")
	}
	if cmd == "plan" {
		return 0
	}

	logPath, done, problems, err := disk.Apply(dir, plan, now)
	for _, p := range problems {
		fmt.Fprintln(stderr, "  problem:", p)
	}
	if err != nil {
		fmt.Fprintln(stderr, "tidy:", err)
		return 1
	}
	if done == 0 {
		if !*asJSON {
			fmt.Fprintln(stdout, "\nNothing to move — the folder is already tidy.")
		}
	} else if !*asJSON {
		fmt.Fprintf(stdout, "\nMoved %d files. Undo log: %s\nChanged your mind?  tidy undo %s\n", done, logPath, shellQuote(dir))
	}
	if len(problems) > 0 {
		return 1
	}
	return 0
}

func runUndo(args []string, stdout, stderr io.Writer) int {
	if len(args) > 1 {
		fmt.Fprintln(stderr, "usage: tidy undo [DIR | LOG]")
		return 2
	}
	target := defaultDir()
	if len(args) == 1 {
		target = args[0]
	}
	logPath := target
	if info, err := os.Stat(target); err == nil && info.IsDir() {
		p, err := disk.LatestLog(target)
		if err != nil {
			fmt.Fprintln(stderr, "tidy:", err)
			return 1
		}
		logPath = p
	}
	restored, problems, err := disk.Undo(logPath)
	if err != nil {
		fmt.Fprintln(stderr, "tidy:", err)
		return 1
	}
	fmt.Fprintf(stdout, "Restored %d files from %s\n", restored, logPath)
	for _, p := range problems {
		fmt.Fprintln(stderr, "  problem:", p)
	}
	if len(problems) > 0 {
		fmt.Fprintln(stderr, "Some files could not be restored; the undo log was kept.")
		return 1
	}
	return 0
}

// parseWithDir lets the folder appear before or after the flags.
func parseWithDir(fl *flag.FlagSet, args []string) (string, error) {
	var dir string
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		dir, args = args[0], args[1:]
	}
	if err := fl.Parse(args); err != nil {
		return "", err
	}
	rest := fl.Args()
	if dir == "" && len(rest) > 0 {
		dir, rest = rest[0], rest[1:]
	}
	if len(rest) > 0 {
		return "", fmt.Errorf("unexpected argument %q", rest[0])
	}
	if dir == "" {
		dir = defaultDir()
	}
	return dir, nil
}

func defaultDir() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return "."
	}
	return filepath.Join(home, "Downloads")
}

func printPlan(w io.Writer, dir string, p organize.Plan, dryRun bool) {
	mode := ""
	if dryRun {
		mode = " (preview — nothing has been changed)"
	}
	fmt.Fprintf(w, "%s: %d files%s\n\n", dir, len(p.Actions), mode)
	width := 0
	for _, a := range p.Actions {
		if n := len([]rune(a.From)); n > width && n <= 40 {
			width = n
		}
	}
	for _, a := range p.Actions {
		pad := strings.Repeat(" ", max(0, width-len([]rune(a.From))))
		switch a.Kind {
		case organize.KindMove:
			note := ""
			if a.Reason != "" {
				note = "   (" + a.Reason + ")"
			}
			fmt.Fprintf(w, "  move  %s%s → %s%s\n", a.From, pad, a.To, note)
		case organize.KindDuplicate:
			fmt.Fprintf(w, "  dupe  %s%s → %s   (same bytes as %s)\n", a.From, pad, a.To, a.DuplicateOf)
		case organize.KindSkip:
			fmt.Fprintf(w, "  skip  %s%s   %s\n", a.From, pad, a.Reason)
		}
	}
	var cats []string
	for c, n := range p.ByCategory {
		cats = append(cats, fmt.Sprintf("%s %d", c, n))
	}
	sort.Strings(cats)
	fmt.Fprintf(w, "\n%d to file, %d duplicates (%s reclaimable once you delete Duplicates/), %d left alone\n",
		p.Moves, p.Duplicates, organize.HumanBytes(p.ReclaimableBytes), p.Skipped)
	if len(cats) > 0 {
		fmt.Fprintf(w, "By folder: %s\n", strings.Join(cats, ", "))
	}
	if dryRun && p.Moves+p.Duplicates > 0 {
		fmt.Fprintf(w, "\nRun `tidy apply %s` to do it (an undo log is kept).\n", shellQuote(dir))
	}
}

func shellQuote(s string) string {
	if s != "" && !strings.ContainsAny(s, " '\"$`\\!*?&;|<>()") {
		return s
	}
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}
