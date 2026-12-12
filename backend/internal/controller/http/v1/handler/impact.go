package handler

import (
	"slices"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// Count only the already authorized items from this immutable revision.
// Multiple locations of one finding do not represent multiple regressions.
// A scope with ambiguous identities cannot prove either a fix or a regression.
func reviewImpact(s *entity.SummaryRead) []openapi.ReviewImpact {
	if s.SourceRestricted {
		return nil
	}
	type scope struct {
		kind      string
		component entity.ID
	}
	canCompare := map[scope]bool{}
	byKind := map[string]*openapi.ReviewImpact{}
	for streamIndex := range s.Streams {
		stream := &s.Streams[streamIndex]
		kind := stream.Kind
		switch kind {
		case "code", "sast", "sca", "secrets", "iac", "image", "docs", "openapi":
		default:
			continue
		}
		if !s.SecurityAllowed && entity.SensitiveSummaryAnalysis(kind) {
			continue
		}
		row := byKind[kind]
		if row == nil {
			row = &openapi.ReviewImpact{AnalysisKind: openapi.AnalysisKind(kind), Reasons: []string{}}
			byKind[kind] = row
		}
		row.Expected++
		if stream.Complete {
			row.Complete++
		}
		key := scope{kind, stream.ComponentID}
		ok := s.BaseSHA != "" && stream.Complete && stream.Comparable
		if previous, exists := canCompare[key]; exists {
			ok = ok && previous
		}
		canCompare[key] = ok
		for _, reason := range stream.Reasons {
			if !slices.Contains(row.Reasons, reason) {
				row.Reasons = append(row.Reasons, reason)
			}
		}
	}
	// Items don't identify the language within a component. Be conservative
	// when only one of several language streams is comparable.
	for streamIndex := range s.Streams {
		stream := &s.Streams[streamIndex]
		if canCompare[scope{stream.Kind, stream.ComponentID}] {
			byKind[stream.Kind].Comparable++
		}
	}
	type finding struct {
		kind, state string
		id          entity.ID
	}
	seen := map[finding]bool{}
	for itemIndex := range s.Items {
		item := &s.Items[itemIndex]
		row := byKind[item.AnalysisKind]
		if row == nil || item.FindingID == nil || item.ComponentID == nil || (!s.SecurityAllowed && item.RequiredRight == "security") {
			continue
		}
		key := finding{item.AnalysisKind, item.Kind, *item.FindingID}
		if seen[key] {
			continue
		}
		if item.Kind != "accepted" && !canCompare[scope{item.AnalysisKind, *item.ComponentID}] {
			continue
		}
		seen[key] = true
		switch item.Kind {
		case entity.FindingNew:
			row.Introduced++
		case entity.FindingResolved:
			row.Resolved++
		case entity.FindingUnchanged:
			row.Persisting++
		case "accepted":
			row.Accepted++
		}
	}
	var rows []openapi.ReviewImpact
	for _, kind := range []string{"code", "sast", "sca", "secrets", "iac", "image", "docs", "openapi"} {
		if row := byKind[kind]; row != nil {
			rows = append(rows, *row)
		}
	}
	return rows
}
