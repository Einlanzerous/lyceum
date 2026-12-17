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
	// knownTagRe recognises markup that was entity-escaped. Only these tags
	// count: a plain-text blurb that escapes a literal "<int>" must keep it.
	knownTagRe = regexp.MustCompile(`(?i)</?(p|div|br|span|a|b|i|u|em|strong|ul|ol|li|h[1-6]|blockquote)\b[^>]*>`)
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
	// Every "<" in raw inner XML is real markup, so strip unconditionally, then
	// decode entities. If that exposes known HTML tags the markup was escaped
	// (or CDATA-wrapped): strip once more. Anything else the decode exposed,
	// like "vector<int>", is text.
	s = stripMarkup(s)
	s = html.UnescapeString(s)
	if knownTagRe.MatchString(s) {
		s = stripMarkup(s)
		s = html.UnescapeString(s)
	}
	lines := strings.Split(s, "\n")
	for i, l := range lines {
		lines[i] = strings.TrimSpace(spaceRe.ReplaceAllString(l, " "))
	}
	s = strings.TrimSpace(blankRe.ReplaceAllString(strings.Join(lines, "\n"), "\n\n"))
	return truncateRunes(s, MaxDescriptionRunes)
}

func stripMarkup(s string) string {
	s = blockTagRe.ReplaceAllString(s, "\n")
	return tagRe.ReplaceAllString(s, "")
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

// publicationYear picks a four-digit year from the OPF's dc:date values, in
// this order: a date labelled opf:event="original-publication", then one
// labelled "publication", then the first date that starts with a year. dc:date is whatever the publisher or converter wrote:
// usually this edition's date, sometimes the file's creation date, so it is the
// edition's year at best, not necessarily the work's (LYCM-144 open question 18).
// 0 means unknown.
func publicationYear(dates []opfDate) int {
	first, publication := 0, 0
	for _, d := range dates {
		m := yearRe.FindStringSubmatch(d.Value)
		if m == nil {
			continue
		}
		y := atoi(m[1])
		if y < 1000 { // "0000" and friends are placeholders, not years
			continue
		}
		switch strings.ToLower(d.Event) {
		case "original-publication":
			return y
		case "publication":
			if publication == 0 {
				publication = y
			}
		}
		if first == 0 {
			first = y
		}
	}
	if publication != 0 {
		return publication
	}
	return first
}

func atoi(s string) int {
	n := 0
	for _, c := range s {
		n = n*10 + int(c-'0')
	}
	return n
}
