package jiracloud

import (
	"encoding/json"
	"net/url"
	"strings"
	"unicode/utf8"

	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

type formatting struct {
	Type  string `json:"type"`
	Attrs struct {
		Href string `json:"href"`
	} `json:"attrs"`
}

type jiraNode struct {
	Type    string       `json:"type"`
	Text    string       `json:"text"`
	Content []jiraNode   `json:"content"`
	Marks   []formatting `json:"marks"`
	Attrs   struct {
		Level int    `json:"level"`
		Order int    `json:"order"`
		State string `json:"state"`
	} `json:"attrs"`
}

var jiraBlocks = map[string]envelope.TaskDescriptionNodeKind{
	"paragraph": "paragraph", "heading": "heading", "hardBreak": "break", "bulletList": "bullet_list", "orderedList": "ordered_list", "listItem": "item",
	"taskList": "checklist", "taskItem": "check", "table": "table", "tableRow": "row", "tableHeader": "header", "tableCell": "cell", "blockquote": "quote", "rule": "rule", "codeBlock": "code_block",
}

var jiraMarks = map[string]envelope.TaskDescriptionNodeKind{"code": "code", "strong": "strong", "em": "emphasis", "strike": "strike", "link": "link"}

type docBudget struct{ nodes, characters int }

func richDescription(raw json.RawMessage) *[]envelope.TaskDescriptionNode {
	var doc jiraNode
	if len(raw) == 0 || len(raw) > 1<<20 || json.Unmarshal(raw, &doc) != nil || doc.Type != "doc" {
		return nil
	}
	b := docBudget{}
	out, ok := b.blocks(doc.Content, 0)
	if !ok || len(out) == 0 {
		return nil
	}
	return &out
}

// Copy only visible text, layout and ordinary web links from the source; media and extension payloads are opaque.
func (b *docBudget) blocks(nodes []jiraNode, depth int) ([]envelope.TaskDescriptionNode, bool) {
	var out []envelope.TaskDescriptionNode
	for i := range nodes {
		n := &nodes[i]
		b.nodes += 1 + len(n.Marks)
		if b.nodes > 4000 || depth+len(n.Marks) > 64 {
			return nil, false
		}
		if n.Type == "text" {
			value := strings.ReplaceAll(n.Text, "\x00", "")
			b.characters += utf8.RuneCountInString(value)
			if b.characters > _descriptionLimit {
				return nil, false
			}
			textDepth := depth
			for _, mark := range n.Marks {
				kind, ok := jiraMarks[mark.Type]
				if !ok {
					continue
				}
				part := envelope.TaskDescriptionNode{Kind: kind, Depth: textDepth}
				if kind == "link" {
					href, err := url.Parse(mark.Attrs.Href)
					if err != nil || len(mark.Attrs.Href) > 4096 || href.Hostname() == "" || href.User != nil || (href.Scheme != "http" && href.Scheme != "https") {
						continue
					}
					part.Href = &mark.Attrs.Href
				}
				out = append(out, part)
				textDepth++
			}
			out = append(out, envelope.TaskDescriptionNode{Kind: "text", Text: &value, Depth: textDepth})
			continue
		}
		kind, ok := jiraBlocks[n.Type]
		if !ok {
			continue
		}
		part := envelope.TaskDescriptionNode{Kind: kind, Depth: depth}
		switch string(kind) {
		case "heading":
			part.Level = new(max(1, min(6, n.Attrs.Level)))
		case "ordered_list":
			if n.Attrs.Order > 1 {
				part.Start = &n.Attrs.Order
			}
		case "check":
			part.Checked = new(n.Attrs.State == "DONE")
		}
		out = append(out, part)
		children, ok := b.blocks(n.Content, depth+1)
		if !ok {
			return nil, false
		}
		out = append(out, children...)
	}
	return out, true
}
