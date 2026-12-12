package jiracloud

import (
	"encoding/json"
	"net/url"
	"strconv"
	"strings"

	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

const _defaultPullField = "GitHub Pull Requests"

func (i *jiraIssue) pullRequestFields(raw map[string]*string, selector string) error {
	selector = strings.TrimSpace(selector)
	if selector == "" {
		selector = _defaultPullField
	}
	fieldID := selector
	suffix, hasPrefix := strings.CutPrefix(selector, "customfield_")
	_, numeric := numericID(suffix)
	if !hasPrefix || !numeric {
		fieldID = ""
		for id, name := range i.Names {
			if _, present := i.Fields.raw[id]; !present || !strings.HasPrefix(id, "customfield_") || !strings.EqualFold(name, selector) {
				continue
			}
			if fieldID != "" {
				return invalidRequest("the Jira pull request field name is ambiguous; use its customfield ID")
			}
			fieldID = id
		}
	}
	data := i.Fields.raw[fieldID]
	if len(data) == 0 || string(data) == "null" {
		return nil
	}
	add := func(value string) {
		for token := range strings.FieldsSeq(value) {
			if link := canonicalPullURL(token); link != "" {
				raw[envelope.JiraPullFieldPrefix+link] = new(fieldID)
			}
		}
	}
	if data[0] == '"' {
		var text string
		if err := json.Unmarshal(data, &text); err != nil {
			return err
		}
		add(text)
		return nil
	}
	var doc pullNode
	if data[0] == '{' && json.Unmarshal(data, &doc) == nil && doc.Type == "doc" {
		doc.links(add)
	}
	return nil
}

type pullAttributes struct {
	URL  string `json:"url"`
	Href string `json:"href"`
}

type pullNode struct {
	Type  string         `json:"type"`
	Text  string         `json:"text"`
	Attrs pullAttributes `json:"attrs"`
	Marks []struct {
		Type  string         `json:"type"`
		Attrs pullAttributes `json:"attrs"`
	} `json:"marks"`
	Content []pullNode `json:"content"`
}

func (n *pullNode) links(add func(string)) {
	switch n.Type {
	case "text":
		for _, m := range n.Marks {
			if m.Type == "link" {
				add(m.Attrs.Href)
				return
			}
		}
		add(n.Text)
	case "inlineCard", "blockCard":
		add(n.Attrs.URL)
	default:
		for i := range n.Content {
			n.Content[i].links(add)
		}
	}
}

// Resolve the host and repository against a collected GitHub repository later. Never fetch user-provided URLs.
func canonicalPullURL(text string) string {
	u, err := url.Parse(text)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.RawPath != "" {
		return ""
	}
	parts := strings.Split(strings.TrimSuffix(strings.TrimPrefix(u.Path, "/"), "/"), "/")
	if len(parts) != 4 || parts[0] == "" || parts[1] == "" || parts[2] != "pull" {
		return ""
	}
	for _, part := range parts[:2] {
		if part == "." || part == ".." || strings.ContainsAny(part, "\\%") {
			return ""
		}
	}
	number, err := strconv.ParseInt(parts[3], 10, 32)
	if err != nil || number < 1 || strconv.FormatInt(number, 10) != parts[3] {
		return ""
	}
	return "https://" + strings.ToLower(u.Host+"/"+parts[0]+"/"+parts[1]) + "/pull/" + parts[3]
}
