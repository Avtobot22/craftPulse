package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/demo-dataset/dataset"
)

type actualClient struct {
	base     string
	http     *http.Client
	keys     map[string]string
	requests map[string]int
}

func (c *actualClient) get(org, operation, path string, query url.Values, dst any) error {
	u := c.base + path
	if len(query) > 0 {
		u += "?" + query.Encode()
	}
	req, err := http.NewRequest(http.MethodGet, u, nil)
	if err != nil {
		return fmt.Errorf("%s: invalid request", operation)
	}
	if org != "" {
		key := c.keys[org]
		if !strings.HasPrefix(key, "cpk_") || len(key) <= len("cpk_") || strings.ContainsAny(key, " \r\n\t") {
			return fmt.Errorf("%s: missing or invalid organization API key", operation)
		}
		req.Header.Set("Authorization", "Bearer "+key)
	}
	req.Header.Set("Accept", "application/json")
	res, err := c.http.Do(req)
	if err != nil {
		c.requests[operation+" transport_error"]++
		return fmt.Errorf("%s: HTTPS request failed", operation)
	}
	defer func() { _ = res.Body.Close() }()
	c.requests[fmt.Sprintf("%s %d", operation, res.StatusCode)]++
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("%s: HTTP %d", operation, res.StatusCode)
	}
	const maxResponse = 32 << 20
	body, err := io.ReadAll(io.LimitReader(res.Body, maxResponse+1))
	if err != nil || len(body) > maxResponse {
		return fmt.Errorf("%s: could not read response within size limit", operation)
	}
	if err := json.Unmarshal(body, dst); err != nil {
		return fmt.Errorf("%s: invalid JSON response", operation)
	}
	return nil
}

type revisionSummary struct {
	ID                   string     `json:"id"`
	SeriesID             string     `json:"series_id"`
	AsOf                 time.Time  `json:"as_of"`
	PublishedAt          *time.Time `json:"published_at"`
	IrreproducibleReason string     `json:"irreproducible_reason"`
}

type revision struct {
	revisionSummary
	Window   dataset.Window  `json:"window"`
	Timezone string          `json:"timezone"`
	Inputs   []revisionInput `json:"inputs"`
}

type revisionInput struct {
	Kind    string `json:"input_kind"`
	ID      string `json:"input_id"`
	Version string `json:"version"`
}

type teamReport struct {
	TeamID        string          `json:"team_id"`
	Period        dataset.Window  `json:"period"`
	Step          string          `json:"step"`
	Revision      revisionSummary `json:"revision"`
	Grouping      string          `json:"grouping"`
	Metrics       []metricSeries  `json:"metrics"`
	AccessLimited *bool           `json:"access_limited"`
}

type metricSeries struct {
	MetricID   string     `json:"metric_id"`
	Definition int        `json:"definition_version"`
	Unit       string     `json:"unit"`
	Estimator  string     `json:"estimator"`
	Points     []apiPoint `json:"points"`
}

type apiPoint struct {
	Start time.Time `json:"point_start"`
	Data  struct {
		State       string       `json:"state"`
		Unit        string       `json:"unit"`
		Value       *json.Number `json:"value"`
		Numerator   *json.Number `json:"numerator"`
		Denominator *json.Number `json:"denominator"`
		N           *int64       `json:"n"`
		LowSample   bool         `json:"low_sample"`
		Reason      string       `json:"reason_code"`
	} `json:"value"`
}

type cohortItem struct {
	Object struct {
		ID string `json:"id"`
	} `json:"object"`
	Role         string `json:"role"`
	Reason       string `json:"reason_code"`
	BasisDeleted bool   `json:"basis_deleted"`
	Interval     *struct {
		From time.Time  `json:"from"`
		To   *time.Time `json:"to"`
	} `json:"interval"`
}

func (c *actualClient) cohort(org, revisionID string, query url.Values) ([]cohortItem, error) {
	query.Set("limit", "200")
	var cohort []cohortItem
	seen := map[string]bool{}
	for {
		var page struct {
			Data          []cohortItem    `json:"data"`
			Next          json.RawMessage `json:"next_cursor"`
			AccessLimited *bool           `json:"access_limited"`
		}
		if err := c.get(org, "listRevisionCohort", "/api/v1/revisions/"+revisionID+"/cohort", query, &page); err != nil {
			return nil, err
		}
		if page.Data == nil || page.AccessLimited == nil || len(page.Next) == 0 {
			return nil, fmt.Errorf("listRevisionCohort: response lacks required fields")
		}
		if *page.AccessLimited {
			return nil, fmt.Errorf("listRevisionCohort: access limited")
		}
		cohort = append(cohort, page.Data...)
		if string(page.Next) == "null" {
			return cohort, nil
		}
		var cursor string
		if err := json.Unmarshal(page.Next, &cursor); err != nil || cursor == "" || seen[cursor] || len(page.Data) == 0 {
			return nil, fmt.Errorf("listRevisionCohort: invalid pagination")
		}
		seen[cursor] = true
		query.Set("cursor", cursor)
	}
}
