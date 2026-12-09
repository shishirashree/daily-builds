// Package organize plans how to tidy a messy folder (typically Downloads):
// which category folder each file belongs in, which files are byte-for-byte
// duplicates, and which files must be left alone. Planning is pure — it works
// on a list of Entry values and never touches the disk — so the same code
// runs in the CLI and, compiled to WebAssembly, in the browser demo.
package organize

import "strings"

// Category folder names, in the order they are reported.
const (
	CatImages        = "Images"
	CatVideos        = "Videos"
	CatAudio         = "Audio"
	CatDocuments     = "Documents"
	CatSpreadsheets  = "Spreadsheets"
	CatPresentations = "Presentations"
	CatEbooks        = "Ebooks"
	CatArchives      = "Archives"
	CatInstallers    = "Installers"
	CatCode          = "Code"
	CatFonts         = "Fonts"
	CatTorrents      = "Torrents"
	CatOther         = "Other"
	DuplicatesDir    = "Duplicates"
)

// Categories lists every category in display order.
var Categories = []string{
	CatImages, CatVideos, CatAudio, CatDocuments, CatSpreadsheets,
	CatPresentations, CatEbooks, CatArchives, CatInstallers, CatCode,
	CatFonts, CatTorrents, CatOther,
}

var extCategory = map[string]string{}

func init() {
	add := func(cat string, exts ...string) {
		for _, e := range exts {
			extCategory[e] = cat
		}
	}
	add(CatImages, "jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "bmp", "tif", "tiff", "svg", "ico", "avif", "raw", "cr2", "nef", "arw", "dng", "psd", "xcf")
	add(CatVideos, "mp4", "mkv", "mov", "avi", "webm", "m4v", "wmv", "flv", "3gp", "mpeg", "mpg", "ts")
	add(CatAudio, "mp3", "wav", "flac", "aac", "m4a", "ogg", "opus", "wma", "aiff", "mid", "midi", "amr")
	add(CatDocuments, "pdf", "doc", "docx", "odt", "rtf", "txt", "md", "pages", "tex", "xps", "eml", "msg")
	add(CatSpreadsheets, "xls", "xlsx", "xlsm", "ods", "csv", "tsv", "numbers")
	add(CatPresentations, "ppt", "pptx", "odp", "key")
	add(CatEbooks, "epub", "mobi", "azw", "azw3", "djvu", "fb2", "cbz", "cbr")
	add(CatArchives, "zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "tbz2", "xz", "txz", "zst", "lz", "iso", "img")
	add(CatInstallers, "exe", "msi", "msix", "appx", "dmg", "pkg", "deb", "rpm", "apk", "aab", "xapk", "appimage", "snap", "flatpakref", "jar")
	add(CatCode, "py", "js", "mjs", "ts", "tsx", "jsx", "go", "rs", "java", "c", "h", "cpp", "hpp", "cs", "rb", "php", "sh", "bat", "ps1", "sql", "json", "yaml", "yml", "toml", "xml", "html", "htm", "css", "ipynb", "kt", "swift", "r", "dart", "lua")
	add(CatFonts, "ttf", "otf", "woff", "woff2", "eot")
	add(CatTorrents, "torrent")
	// "ts" is ambiguous (MPEG transport stream vs TypeScript). Downloads
	// folders see far more .ts video segments than loose TypeScript files.
	extCategory["ts"] = CatVideos
}

// multiExts are compound extensions that must be kept together when a file is
// renamed ("backup.tar.gz" → "backup (1).tar.gz", not "backup.tar (1).gz").
var multiExts = []string{".tar.gz", ".tar.bz2", ".tar.xz", ".tar.zst", ".tar.lz"}

// SplitExt splits a file name into base and extension, keeping compound
// archive extensions together. Leading-dot names (".bashrc") have no extension.
func SplitExt(name string) (base, ext string) {
	lower := strings.ToLower(name)
	for _, m := range multiExts {
		if strings.HasSuffix(lower, m) && len(name) > len(m) {
			return name[:len(name)-len(m)], name[len(name)-len(m):]
		}
	}
	i := strings.LastIndexByte(name, '.')
	if i <= 0 || i == len(name)-1 {
		return name, ""
	}
	return name[:i], name[i:]
}

// Categorize returns the category folder for a file name based on its
// extension (case-insensitive). Unknown or missing extensions go to Other.
func Categorize(name string) string {
	_, ext := SplitExt(name)
	if ext == "" {
		return CatOther
	}
	ext = strings.ToLower(ext[1:])
	if strings.Contains(ext, ".") { // compound archive extension
		return CatArchives
	}
	if c, ok := extCategory[ext]; ok {
		return c
	}
	return CatOther
}

// partialExts mark downloads that are still in progress or were abandoned.
// Moving them would break the browser's download.
var partialExts = map[string]bool{
	"crdownload": true, "part": true, "partial": true, "download": true,
	"opdownload": true, "tmp": true, "!ut": true, "aria2": true,
}

var systemFiles = map[string]bool{
	"desktop.ini": true, "thumbs.db": true, ".ds_store": true, ".localized": true,
}

// skipReason explains why a file must not be touched, or returns "".
func skipReason(name string) string {
	lower := strings.ToLower(name)
	if systemFiles[lower] {
		return "system file"
	}
	if strings.HasPrefix(lower, UndoLogPrefix) {
		return "tidy undo log"
	}
	if strings.HasPrefix(name, ".") {
		return "hidden file"
	}
	if i := strings.LastIndexByte(lower, '.'); i > 0 && partialExts[lower[i+1:]] {
		return "unfinished download"
	}
	if strings.HasPrefix(lower, "~$") || strings.HasPrefix(lower, ".~lock.") {
		return "office lock file (document is open)"
	}
	return ""
}
