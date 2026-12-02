package jiracloud

import (
	"encoding/json"
	"strings"
)

const _descriptionLimit = 16000

type documentNode struct {
	Type    string         `json:"type"`
	Text    string         `json:"text"`
	Content []documentNode `json:"content"`
}

// issueDescription projects readable Atlassian Document Format text. It does
// not interpret markup, attachments, attributes, or URLs in marks.
func issueDescription(raw json.RawMessage) *string {
	if len(raw) == 0 {
		return nil
	}
	var text string
	if raw[0] == '"' {
		if json.Unmarshal(raw, &text) != nil {
			return nil
		}
	} else {
		var doc documentNode
		if json.Unmarshal(raw, &doc) != nil || doc.Type != "doc" {
			return nil
		}
		var b strings.Builder
		doc.writeText(&b, 0)
		text = b.String()
	}
	text = strings.TrimSpace(strings.ReplaceAll(text, "\x00", ""))
	return optional(trimCharacters(text, _descriptionLimit))
}

func trimCharacters(text string, limit int) string {
	characters := 0
	for i := range text {
		if characters == limit {
			return strings.TrimSpace(text[:i])
		}
		characters++
	}
	return text
}

func (n *documentNode) writeText(b *strings.Builder, depth int) {
	if depth > 64 || b.Len() >= 4*_descriptionLimit {
		return
	}
	switch n.Type {
	case "text":
		b.WriteString(n.Text)
		return
	case "hardBreak":
		b.WriteByte('\n')
		return
	case "listItem":
		b.WriteString("• ")
	}
	for i := range n.Content {
		n.Content[i].writeText(b, depth+1)
	}
	switch n.Type {
	case "paragraph", "heading", "codeBlock", "blockquote", "rule", "tableRow":
		b.WriteByte('\n')
	case "tableCell", "tableHeader":
		b.WriteByte('\t')
	}
}
