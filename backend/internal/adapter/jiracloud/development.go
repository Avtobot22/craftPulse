package jiracloud

import (
	"context"
	"encoding/json"
	"maps"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

// Reading the Development panel adds a summary and one detail request per provider to the issue walk.
const (
	_developmentIssueLimit = 5
	_developmentFieldType  = "com.atlassian.jira.plugins.jira-development-integration-plugin:devsummarycf"
)

type jiraFieldSchema struct {
	Custom string `json:"custom"`
}

type developmentCount struct {
	Count       *int      `json:"count"`
	LastUpdated *jiraTime `json:"lastUpdated"`
}

type developmentSummary struct {
	Errors       []json.RawMessage `json:"errors"`
	ConfigErrors []json.RawMessage `json:"configErrors"`
	Summary      struct {
		PullRequest struct {
			ByInstanceType map[string]developmentCount `json:"byInstanceType"`
			Overall        developmentCount            `json:"overall"`
		} `json:"pullrequest"`
	} `json:"summary"`
}

type developmentDetails struct {
	Errors []json.RawMessage `json:"errors"`
	Detail []struct {
		PullRequests []struct {
			URL string `json:"url"`
		} `json:"pullRequests"`
	} `json:"detail"`
}

func (s source) developmentGET(ctx context.Context, kind string, query url.Values, result any) error {
	response, err := s.request(ctx, "development_"+kind, "/rest/dev-status/latest/issue/"+kind, query, true) //nolint:bodyclose // DecodeJSON closes the response.
	if err != nil {
		return err
	}
	return adaptersdk.DecodeJSON(response, result)
}

func (s source) developmentFields(ctx context.Context, issue *jiraIssue, raw map[string]*string) error {
	// Missing schemas, provider errors or hidden detail pages cannot establish that an old association was removed.
	raw[envelope.JiraDevelopmentReadState] = new("unavailable")
	if issue.hasDevelopment() {
		return s.readDevelopment(ctx, issue.ID, raw)
	}
	return nil
}

func (i *jiraIssue) hasDevelopment() bool {
	for key, schema := range i.Schema {
		if _, present := i.Fields.raw[key]; present && schema.Custom == _developmentFieldType {
			return true
		}
	}
	return false
}

func (s source) readDevelopment(ctx context.Context, id string, raw map[string]*string) error {
	query := url.Values{"issueId": {id}}
	var summary developmentSummary
	if err := s.developmentGET(ctx, "summary", query, &summary); err != nil {
		if hidden(err) {
			return nil
		}
		return err
	}
	pulls := summary.Summary.PullRequest
	if len(summary.Errors)+len(summary.ConfigErrors) > 0 || pulls.Overall.Count == nil || *pulls.Overall.Count < 0 || len(pulls.ByInstanceType) > 64 {
		return nil
	}
	if at := pulls.Overall.LastUpdated; at != nil && !at.IsZero() {
		raw["jira.development/last_updated"] = new(at.UTC().Format(time.RFC3339Nano))
	}
	complete := true
	seen := 0
	query.Set("dataType", "pullrequest")
	for _, provider := range slices.Sorted(maps.Keys(pulls.ByInstanceType)) {
		count := pulls.ByInstanceType[provider].Count
		if count == nil || *count < 0 || strings.TrimSpace(provider) == "" {
			complete = false
			continue
		}
		if *count == 0 {
			continue
		}
		query.Set("applicationType", provider)
		var details developmentDetails
		if err := s.developmentGET(ctx, "detail", query, &details); err != nil {
			if hidden(err) {
				complete = false
				continue
			}
			return err
		}
		if len(details.Errors) > 0 || details.Detail == nil {
			complete = false
			continue
		}
		urls := make(map[string]bool)
		for _, group := range details.Detail {
			for _, pr := range group.PullRequests {
				if pr.URL == "" {
					complete = false
					continue
				}
				urls[pr.URL] = true
				if canonical := canonicalPullURL(pr.URL); canonical != "" {
					raw[envelope.JiraPullFieldPrefix+canonical] = new(envelope.JiraDevelopmentSource)
				}
			}
		}
		seen += len(urls)
		// Jira can report only the dominant PR status for this application. The overall count covers every status.
		if len(urls) < *count {
			complete = false
		}
	}
	// dev-status serves a list per application type with no continuation token. The count also detects truncation.
	if complete && seen == *pulls.Overall.Count {
		delete(raw, envelope.JiraDevelopmentReadState)
	}
	return nil
}
