package ingestqc

import (
	"path/filepath"
	"testing"

	"github.com/magos/lyceum/internal/epub"
)

func TestPathMismatch(t *testing.T) {
	root := filepath.FromSlash("/lib/watch")
	at := func(rel string) string { return filepath.Join(root, filepath.FromSlash(rel)) }
	const wakes = "James S. A. Corey/Leviathan Wakes ()/Leviathan Wakes.epub"

	tests := []struct {
		name  string
		root  string
		path  string
		title string
		auth  string
		want  bool
	}{
		{"both disagree (Dragon's Path under Leviathan Wakes)", root, at(wakes), "The Dragon's Path", "Daniel Abraham", true},
		{"both disagree, year suffix", root, at("James S. A. Corey/Leviathan Wakes (2011)/x.epub"), "The Dragon's Path", "Daniel Abraham", true},
		{"only title disagrees", root, at(wakes), "The Dragon's Path", "James S. A. Corey", false},
		{"only author disagrees", root, at(wakes), "Leviathan Wakes", "Daniel Abraham", false},
		{"both agree", root, at(wakes), "Leviathan Wakes", "James S. A. Corey", false},
		{"subtitle-extended title", root, at(wakes), "Leviathan Wakes: Book One of the Expanse", "Daniel Abraham", false},
		{"folder longer than title, half match", root, at("Brandon Sanderson/The Way of Kings Part One/x.epub"), "The Way of Kings", "Someone Else", false},
		{"apostrophe", root, at("Daniel Abraham/Dragons Path/x.epub"), "The Dragon’s Path", "Other Person", false},
		{"apostrophe folder side", root, at("Daniel Abraham/The Dragon's Path/x.epub"), "The Dragons Path", "Other Person", false},
		{"accented", root, at("Frank Herbert/Shogun/x.epub"), "Shōgun", "Someone Else", false},
		{"initialled author with matching title", root, at("J. R. R. Tolkien/The Hobbit/x.epub"), "The Hobbit", "John Ronald Reuel Tolkien", false},
		{"initialled author only agrees by surname", root, at("J. R. R. Tolkien/Wrong Title/x.epub"), "Another Book", "John Ronald Reuel Tolkien", false},
		{"inverted author", root, at("Ursula K. Le Guin/Wrong Title/x.epub"), "Another Book", "Le Guin, Ursula K.", false},
		{"title folder ends in ()", root, at("A B/Leviathan Wakes ()/x.epub"), "Leviathan Wakes", "Other Person", false},
		{"folder is only stop tokens", root, at("A B/The A/x.epub"), "Something", "Other Person", false},
		{"folder is only empty parens", root, at("A B/()/x.epub"), "Something", "Other Person", false},
		{"missing title", root, at(wakes), "", "Daniel Abraham", false},
		{"missing creator", root, at(wakes), "The Dragon's Path", "", false},
		{"CJK metadata under Latin folders", root, at(wakes), "三体", "刘慈欣", false},
		{"CJK folders over Latin metadata", root, at("刘慈欣/三体/x.epub"), "The Three-Body Problem", "Liu Cixin", false},
		{"upload (no path)", root, "", "The Dragon's Path", "Daniel Abraham", false},
		{"upload (no root)", "", at(wakes), "The Dragon's Path", "Daniel Abraham", false},
		{"loose file in root", root, at("x.epub"), "The Dragon's Path", "Daniel Abraham", false},
		{"one folder deep", root, at("Corey/x.epub"), "The Dragon's Path", "Daniel Abraham", false},
		{"too deep", root, at("A/B/C/x.epub"), "The Dragon's Path", "Daniel Abraham", false},
		{"outside root", root, filepath.FromSlash("/elsewhere/A/B/x.epub"), "The Dragon's Path", "Daniel Abraham", false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			md := &epub.Metadata{Title: tc.title, Author: tc.auth}
			if got := PathMismatch(tc.root, tc.path, md); got != tc.want {
				t.Fatalf("PathMismatch = %v, want %v", got, tc.want)
			}
		})
	}
}
