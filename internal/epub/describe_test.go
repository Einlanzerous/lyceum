package epub

import (
	"strings"
	"testing"
)

func parseSpec(t *testing.T, extra string) *Metadata {
	t.Helper()
	md, err := ParseBytes(buildEPUB(t, sampleSpec{
		opfPath: "content.opf", title: "T", creator: "A", language: "en",
		identifier: "urn:uuid:1", coverStyle: "meta", coverBytes: fakePNG,
		extraMeta: extra,
	}))
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	return md
}

func TestDescriptionAndYear(t *testing.T) {
	cases := []struct {
		name     string
		extra    string
		wantDesc string
		wantYear int
	}{
		{"neither", ``, "", 0},
		{"plain text", `<dc:description>A man lives alone in a house of endless halls.</dc:description>`,
			"A man lives alone in a house of endless halls.", 0},
		{"entity-escaped html",
			`<dc:description>&lt;p&gt;First &amp;amp; foremost.&lt;/p&gt;&lt;p&gt;Second&lt;br/&gt;line.&lt;/p&gt;</dc:description>`,
			"First & foremost.\n\nSecond\nline.", 0},
		{"xhtml child elements",
			`<dc:description><p>One <b>bold</b> claim.</p><p>Two.</p></dc:description>`,
			"One bold claim.\n\nTwo.", 0},
		{"cdata html", `<dc:description><![CDATA[<div>Wrapped <i>text</i></div>]]></dc:description>`,
			"Wrapped text", 0},
		{"whitespace collapsed", "<dc:description>  a \n\n\n\n b\t\tc  </dc:description>", "a\n\nb c", 0},
		{"empty description is skipped, next one used",
			`<dc:description>  </dc:description><dc:description>Real one</dc:description>`, "Real one", 0},
		{"year from full date", `<dc:date>2020-09-15T00:00:00Z</dc:date>`, "", 2020},
		{"year only", `<dc:date>1965</dc:date>`, "", 1965},
		{"first date wins", `<dc:date>2011-01-01</dc:date><dc:date>2024-05-05</dc:date>`, "", 2011},
		{"original publication wins",
			`<dc:date>2024-05-05</dc:date><dc:date xmlns:opf="http://www.idpf.org/2007/opf" opf:event="original-publication">1965-08-01</dc:date>`,
			"", 1965},
		{"original publication beats an earlier-listed publication date",
			`<dc:date xmlns:opf="http://www.idpf.org/2007/opf" opf:event="publication">2015</dc:date><dc:date xmlns:opf="http://www.idpf.org/2007/opf" opf:event="original-publication">1965</dc:date>`,
			"", 1965},
		{"publication beats an unlabelled date",
			`<dc:date>2024-05-05</dc:date><dc:date xmlns:opf="http://www.idpf.org/2007/opf" opf:event="publication">2015</dc:date>`,
			"", 2015},
		{"escaped angle brackets in plain text survive",
			`<dc:description>Master std::vector&lt;int&gt; and Map&lt;K, V&gt; in C++; aged 8 &lt; age &lt; 12 &gt; adults.</dc:description>`,
			"Master std::vector<int> and Map<K, V> in C++; aged 8 < age < 12 > adults.", 0},
		{"junk date ignored", `<dc:date>unknown</dc:date>`, "", 0},
		{"placeholder zero year ignored", `<dc:date>0000-00-00</dc:date><dc:date>1999</dc:date>`, "", 1999},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			md := parseSpec(t, c.extra)
			if md.Description != c.wantDesc {
				t.Errorf("description = %q, want %q", md.Description, c.wantDesc)
			}
			if md.PublishedYear != c.wantYear {
				t.Errorf("year = %d, want %d", md.PublishedYear, c.wantYear)
			}
		})
	}
}

func TestDescriptionIsCapped(t *testing.T) {
	long := strings.Repeat("word ", 1000)
	md := parseSpec(t, `<dc:description>`+long+`</dc:description>`)
	if n := len([]rune(md.Description)); n > MaxDescriptionRunes+1 {
		t.Fatalf("description has %d runes, cap %d", n, MaxDescriptionRunes)
	}
	if !strings.HasSuffix(md.Description, "…") {
		t.Errorf("truncated description should end with an ellipsis, got %q", md.Description[len(md.Description)-10:])
	}
}
