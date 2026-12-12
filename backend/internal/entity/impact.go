package entity

import "slices"

type ReviewImpact struct {
	AnalysisKind                                                                       string
	Expected, Complete, Reused, Comparable, Introduced, Resolved, Persisting, Accepted int
	Reasons                                                                            []string
}

// Count only the already authorized items from this immutable revision.
// Multiple locations of one finding do not represent multiple regressions.
// A scope with ambiguous identities cannot prove either a fix or a regression.
func (s *SummaryRead) ReviewImpact() []ReviewImpact {
	if s.SourceRestricted {
		return nil
	}
	type scope struct {
		kind      string
		component ID
	}
	canCompare := map[scope]bool{}
	byKind := map[string]*ReviewImpact{}
	for streamIndex := range s.Streams {
		stream := &s.Streams[streamIndex]
		kind := stream.Kind
		switch kind {
		case "code", "sast", "sca", "secrets", "iac", "image", "docs", "openapi":
		default:
			continue
		}
		if !s.SecurityAllowed && SensitiveSummaryAnalysis(kind) {
			continue
		}
		row := byKind[kind]
		if row == nil {
			row = &ReviewImpact{AnalysisKind: kind, Reasons: []string{}}
			byKind[kind] = row
		}
		row.Expected++
		if stream.Reused {
			row.Reused++
		}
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
		id          ID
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
		case FindingNew:
			row.Introduced++
		case FindingResolved:
			row.Resolved++
		case FindingUnchanged:
			row.Persisting++
		case "accepted":
			row.Accepted++
		}
	}
	var rows []ReviewImpact
	for _, kind := range []string{"code", "sast", "sca", "secrets", "iac", "image", "docs", "openapi"} {
		if row := byKind[kind]; row != nil {
			rows = append(rows, *row)
		}
	}
	return rows
}
