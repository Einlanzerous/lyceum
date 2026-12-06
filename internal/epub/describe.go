package epub

import (
	"html"
	"regexp"
	"strings"
	"unicode/utf8"
)

// MaxDescriptionRunes caps the stored description. Publisher blurbs are a
// paragraph or two; a few outliers carry a whole review roundup, and the
// description rides along on every row of GET /library.
const MaxDescriptionRunes = 2000

var (
	// Block-level and line-break tags become a newline so paragraphs stay
	// apart once the markup is gone.
	blockTagRe = regexp.MustCompile(`(?i)</?(p|div|br|li|ul|ol|h[1-6]|blockquote)\b[^>]*>`)
	tagRe      = regexp.MustCompile(`(?s)<[^>]*>`)
	cdataRe    = regexp.MustCompile(`(?s)<!\[CDATA\[(.*?)\]\]>`)
	spaceRe    = regexp.MustCompile(`[ \t\f\v\x{00a0}]+`)
	blankRe    = regexp.MustCompile(`\n{3,}`)
	yearRe     = regexp.MustCompile(`^\s*(\d{4})`)
)

// plainText turns an OPF dc:description into plain text. Descriptions come in
// three shapes: plain text, XHTML child elements, and HTML escaped as text
// (&lt;p&gt;…) or wrapped in CDATA, so the input is the element's raw inner XML
// and markup is stripped before and after the entities are decoded.
func plainText(raw string) string {
	s := cdataRe.ReplaceAllString(raw, "$1")
	for range 2 { // second pass catches HTML that was entity-escaped
		s = blockTagRe.ReplaceAllString(s, "\n")
		s = tagRe.ReplaceAllString(s, "")
		s = html.UnescapeString(s)
	}
	lines := strings.Split(s, "\n")
	for i, l := range lines {
		lines[i] = strings.TrimSpace(spaceRe.ReplaceAllString(l, " "))
	}
	s = strings.TrimSpace(blankRe.ReplaceAllString(strings.Join(lines, "\n"), "\n\n"))
	return truncateRunes(s, MaxDescriptionRunes)
}

// truncateRunes cuts s to at most n runes, at a word boundary where there is
// one, and marks the cut with an ellipsis.
func truncateRunes(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	cut := string([]rune(s)[:n])
	if i := strings.LastIndexAny(cut, " \n"); i > n/2 {
		cut = cut[:i]
	}
	return strings.TrimRight(cut, " \n.,;:") + "…"
}

// publicationYear picks a four-digit year from the OPF's dc:date values. A date
// the file labels as the original publication wins; otherwise the first date
// that starts with a year. dc:date is whatever the publisher or converter wrote:
// usually this edition's date, sometimes the file's creation date, so it is the
// edition's year at best, not necessarily the work's (LYCM-144 open question 18).
// 0 means unknown.
func publicationYear(dates []opfDate) int {
	best := 0
	for _, d := range dates {
		m := yearRe.FindStringSubmatch(d.Value)
		if m == nil {
			continue
		}
		y := atoi(m[1])
		if y < 1000 { // "0000" and friends are placeholders, not years
			continue
		}
		ev := strings.ToLower(d.Event)
		if ev == "original-publication" || ev == "publication" {
			return y
		}
		if best == 0 {
			best = y
		}
	}
	return best
}

func atoi(s string) int {
	n := 0
	for _, c := range s {
		n = n*10 + int(c-'0')
	}
	return n
}
