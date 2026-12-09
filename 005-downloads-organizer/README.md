# Downloads Folder Organizer (`tidy`)

**Live demo:** https://shishirashree.github.io/daily-builds/005-downloads-organizer/

A small Go CLI that files every loose download into a folder by type, sets byte-identical duplicates aside, leaves half-finished downloads alone, shows you the whole plan before touching anything, and can undo a run from its log.

## The problem

Everyone's Downloads folder ends up the same way: hundreds of files with names like `IMG_20261102_183012 (1).jpg`, `Offer_Letter (2).pdf`, `VSCodeUserSetup-x64.exe` and `electricity_bill - Copy.pdf`, all in one list. Finding last month's bill means scrolling; the disk fills with three copies of the same 2 GB installer; and the "clean it up this weekend" never happens because doing it by hand is slow and scary.

Existing options each fall short for a nervous user:

- **Manual sorting** takes an hour and you still miss duplicates, because `report (1).pdf` might or might not be the same as `report.pdf`.
- **Organizer apps and scripts** often move files immediately, delete "duplicates" judged by name, or break a browser download that's still in progress. There's rarely an undo.

## How this solves it

1. **Preview first.** `tidy` with no arguments only prints the plan for `~/Downloads`. Nothing moves until you run `tidy apply`.
2. **Files by type** into `Images/`, `Videos/`, `Audio/`, `Documents/`, `Spreadsheets/`, `Presentations/`, `Ebooks/`, `Archives/`, `Installers/`, `Code/`, `Fonts/`, `Torrents/`, `Other/` (~150 extensions, case-insensitive, `.tar.gz` kept together). Optional `--layout type-month` (`Images/2026-11/`) or `month` (`2026-11/`).
3. **Finds real duplicates by content, not name.** Files are compared by SHA-256, but only files that share an exact size are ever read, so a big folder scans in seconds. Copies go to `Duplicates/`, never deleted. The **original keeps its clean name**: `report.pdf` is kept over `report (1).pdf` / `report - Copy.pdf` / `report copy 2.pdf`, then the oldest copy wins.
4. **Never breaks what you're using.** Skips `.crdownload`, `.part`, `.download`, `.tmp` and other in-progress downloads, Office `~$` lock files, hidden/system files (`desktop.ini`, `.DS_Store`), and anything changed in the last 5 minutes (`--min-age`).
5. **Never overwrites.** Name clashes (including `Resume.pdf` vs `resume.pdf`, which can't coexist on Windows/macOS) get a ` (1)` suffix. If an identical file was already filed by an earlier run, the new copy is recognised as a duplicate of it.
6. **Undo.** Every `apply` writes `.tidy-undo-YYYYMMDD-HHMMSS.json` in the folder. `tidy undo` moves everything back, newest first, removes the folders it created if they're empty, refuses to overwrite a file that has since taken an old name, and keeps the log if anything couldn't be restored.

## Install and run

Needs Go 1.22+.

```bash
go install github.com/shishirashree/daily-builds/005-downloads-organizer/cmd/tidy@latest

tidy                         # preview ~/Downloads (changes nothing)
tidy apply                   # do it, writes an undo log
tidy undo                    # put everything back (newest log)
```

From a clone, try it on a made-up messy folder first:

```bash
cd 005-downloads-organizer
go run ./cmd/tidy make-sample /tmp/messy     # 27 sample files, incl. duplicates and a half-download
go run ./cmd/tidy /tmp/messy                 # preview
go run ./cmd/tidy apply /tmp/messy --layout type-month
go run ./cmd/tidy undo /tmp/messy
```

Flags for `plan` / `apply`:

| Flag | Default | Meaning |
|------|---------|---------|
| `--layout type\|type-month\|month` | `type` | Folder structure |
| `--min-age 5m` | `5m` | Skip files modified more recently (`0` to include all) |
| `--keep-dupes` | off | File duplicates normally instead of into `Duplicates/` |
| `--json` | off | Print the plan as JSON (for scripts) |

Run the tests:

```bash
go test ./...
```

## Example output

```
/tmp/messy: 27 files (preview — nothing has been changed)

  move  app-release.apk                       → Installers/app-release.apk
  move  Atomic Habits.epub                    → Ebooks/Atomic Habits.epub
  dupe  electricity_bill_nov - Copy.pdf       → Duplicates/electricity_bill_nov - Copy.pdf   (same bytes as electricity_bill_nov.pdf)
  move  electricity_bill_nov.pdf              → Documents/electricity_bill_nov.pdf
  dupe  Offer_Letter_Acme (1).pdf             → Duplicates/Offer_Letter_Acme (1).pdf   (same bytes as Offer_Letter_Acme.pdf)
  dupe  Offer_Letter_Acme (2).pdf             → Duplicates/Offer_Letter_Acme (2).pdf   (same bytes as Offer_Letter_Acme.pdf)
  move  Offer_Letter_Acme.pdf                 → Documents/Offer_Letter_Acme.pdf
  move  Resume.pdf                            → Documents/Resume.pdf
  move  resume.pdf                            → Documents/resume (1).pdf   (renamed: Documents/resume.pdf already taken)
  ...
  skip  desktop.ini                             system file
  skip  lecture-08-recording.mp4.crdownload     unfinished download
  skip  ~$budget-2026.xlsx                      office lock file (document is open)

20 to file, 4 duplicates (203.4 KB reclaimable once you delete Duplicates/), 3 left alone
By folder: Archives 2, Audio 1, Code 1, Documents 4, Ebooks 1, Images 3, Installers 2, Other 1, Presentations 1, Spreadsheets 2, Torrents 1, Videos 1

Run `tidy apply /tmp/messy` to do it (an undo log is kept).
```

## The browser demo

`index.html` runs the **same `organize` package**, compiled to WebAssembly (`cmd/wasm` → `web/tidy.wasm`). It opens showing the plan the CLI produced for the sample folder (`web/sample.js`), then re-plans live once the wasm loads. You can pick your own folder or files: they are read only in your browser (and only same-size files are hashed, like the CLI). A web page can't move files on your disk, so the page shows the plan; the CLI does the moving.

Rebuild the demo's generated files after changing Go code:

```bash
./build-web.sh
```

## Design notes

- `organize` is pure: `Build(entries, options, existing) Plan` takes names, sizes, times and hashes and never touches the disk. That's what makes it testable with plain tables and portable to WebAssembly. `disk` does scanning, hashing, applying and undo; `cmd/tidy` is only argument parsing and printing.
- Planning is deterministic (sorted, case-insensitive) so the same folder always gives the same plan, and a preview matches the apply.
- `apply` re-checks each destination right before renaming, so a file that appeared after planning is never overwritten.
- Only the top level of the folder is organized. Sub-folders are treated as things you already sorted.
- Undo logs reject absolute paths and `..`, so a tampered log can't move files outside the folder.

## Limitations

- `os.Rename` only: the destination folders are inside the source folder, so this is always on one disk.
- Category is decided by extension. A `.ts` file is assumed to be a video segment, not TypeScript.
- Duplicates are only detected among files at the top level and against the exact destination path from an earlier run, not across your whole disk.
- The browser demo's 2.2 MB wasm (≈640 KB gzipped) is the standard Go runtime; TinyGo would shrink it.

## Ideas to extend this

1. **Watch mode**: use `fsnotify` to file each new download a few minutes after it finishes.
2. **Rules file**: let users add rules like `*invoice*.pdf → Finance/Invoices` in a small TOML file, checked before the extension rules.
3. **Duplicates report across folders**: hash everything under a tree and show the biggest wasted space first, reusing the same "keep the clean name" logic.
