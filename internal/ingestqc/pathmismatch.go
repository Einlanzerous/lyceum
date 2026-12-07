package ingestqc

import (
	"path/filepath"
	"regexp"
	"strings"
	"unicode"

	"github.com/magos/lyceum/internal/dedup"
	"github.com/magos/lyceum/internal/epub"
)

// FlagPathMismatch marks a watched-folder EPUB whose author and title both
// contradict the folders it was filed under. Like FlagPossibleDuplicate it is
// not decided by Detect: it needs the watch root and the file's path, so ingest
// adds it after asking PathMismatch.
//
// It exists for the acquisition pipeline, which files a download under the
// folders of the book it believed it was fetching. A pack grabbed for
// "Leviathan Wakes" held The Dragon's Path and was filed as Leviathan Wakes;
// nothing in the file itself looks wrong, only its location does.
const FlagPathMismatch = "path_mismatch"

// emptyOrYearSuffix matches the trailing "()" or "(2011)" many title folders end
// in, so the folder compares by its words alone.
var emptyOrYearSuffix = regexp.MustCompile(`\s*\(\d*\)$`)

// stopTokens are too common to say anything about which book a title is.
var stopTokens = map[string]bool{"the": true, "a": true, "an": true, "of": true, "and": true}

// minAuthorToken is the shortest author token that counts as shared. Initials
// ("J", "S") are common to unrelated people.
const minAuthorToken = 2

// PathMismatch reports whether a file at path, under the watch root, is filed as
// <root>/<Author>/<Title folder>/<file> while BOTH its EPUB creator and its EPUB
// title disagree with those folders. A false positive costs one approve in the
// review queue, so every doubtful case answers false:
//
//   - any other layout (a loose file, deeper nesting) or an empty root;
//   - a missing EPUB title or creator, or a side with no significant tokens;
//   - a side where folder and metadata are written in different scripts, which
//     cannot be compared token by token.
//
// Title disagrees when fewer than half of the title folder's significant tokens
// (see significantTokens) occur in the EPUB title, so a subtitle-extended title
// agrees. Author disagrees when the author folder and the EPUB creator share no
// token of two or more characters, so initials, inversion ("Corey, James") and
// accents do not matter.
func PathMismatch(root, path string, md *epub.Metadata) bool {
	if root == "" || path == "" || md == nil {
		return false
	}
	rel, err := filepath.Rel(root, path)
	if err != nil {
		return false
	}
	parts := strings.Split(filepath.ToSlash(rel), "/")
	if len(parts) != 3 || parts[0] == ".." {
		return false
	}
	authorDir := parts[0]
	titleDir := emptyOrYearSuffix.ReplaceAllString(strings.TrimSpace(parts[1]), "")

	folderTitle := significantTokens(titleDir)
	epubTitle := significantTokens(md.Title)
	authorFolder := authorTokens(authorDir)
	epubAuthor := authorTokens(md.Author)
	if len(folderTitle) == 0 || len(epubTitle) == 0 || len(authorFolder) == 0 || len(epubAuthor) == 0 {
		return false
	}
	if !sharesScript(titleDir, md.Title) || !sharesScript(authorDir, md.Author) {
		return false
	}

	have := make(map[string]bool, len(epubTitle))
	for _, t := range epubTitle {
		have[t] = true
	}
	matched := 0
	for _, t := range folderTitle {
		if have[t] {
			matched++
		}
	}
	titleDisagrees := matched*2 < len(folderTitle)

	authorSet := make(map[string]bool, len(epubAuthor))
	for _, t := range epubAuthor {
		authorSet[t] = true
	}
	authorDisagrees := true
	for _, t := range authorFolder {
		if authorSet[t] {
			authorDisagrees = false
			break
		}
	}
	return titleDisagrees && authorDisagrees
}

// apostropheStripper removes the apostrophes that otherwise split "Abaddon's"
// into "abaddon" and "s" on one side but not the other.
var apostropheStripper = strings.NewReplacer("'", "", "’", "", "ʼ", "", "`", "")

// significantTokens folds s the way dedup does (case, accents, punctuation),
// after dropping apostrophes, and returns its words without the stop tokens.
func significantTokens(s string) []string {
	var out []string
	for _, t := range strings.Fields(dedup.NormalizeTitle(apostropheStripper.Replace(s))) {
		if !stopTokens[t] {
			out = append(out, t)
		}
	}
	return out
}

// authorTokens folds an author (undoing "Surname, Given") and keeps the tokens
// long enough to identify a person.
func authorTokens(s string) []string {
	var out []string
	for _, t := range strings.Fields(dedup.NormalizeAuthor(apostropheStripper.Replace(s))) {
		if len([]rune(t)) >= minAuthorToken {
			out = append(out, t)
		}
	}
	return out
}

// sharesScript reports whether a and b use at least one writing system in
// common, so a Latin-script folder is never compared with a CJK title.
func sharesScript(a, b string) bool {
	sa, sb := scriptsOf(a), scriptsOf(b)
	for k := range sa {
		if sb[k] {
			return true
		}
	}
	return false
}

func scriptsOf(s string) map[string]bool {
	out := map[string]bool{}
	for _, r := range s {
		if !unicode.IsLetter(r) {
			continue
		}
		switch {
		case unicode.Is(unicode.Latin, r):
			out["latin"] = true
		case unicode.Is(unicode.Han, r), unicode.Is(unicode.Hiragana, r), unicode.Is(unicode.Katakana, r):
			out["cjk"] = true
		case unicode.Is(unicode.Hangul, r):
			out["hangul"] = true
		case unicode.Is(unicode.Cyrillic, r):
			out["cyrillic"] = true
		case unicode.Is(unicode.Greek, r):
			out["greek"] = true
		case unicode.Is(unicode.Arabic, r):
			out["arabic"] = true
		case unicode.Is(unicode.Hebrew, r):
			out["hebrew"] = true
		default:
			out["other"] = true
		}
	}
	return out
}
