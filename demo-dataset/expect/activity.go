package expect

import (
	"fmt"
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/demo-dataset/dataset"
)

type mrSnapshot struct {
	mr            ObservedMR
	ready, merged time.Time
	response      time.Time
	readyOffset   string
	open, draft   bool
	openFallback  bool
	reviewers     *[]string
}

func (s *loadedSource) snapshot(mr ObservedMR, cutoff time.Time) mrSnapshot {
	v := mrSnapshot{mr: mr, draft: mr.Draft, reviewers: mr.Reviewers}
	opened := s.event(mr.ID)
	if !opened.Before(cutoff) {
		return v
	}
	v.open = true
	if !v.draft {
		v.ready, v.readyOffset = opened, s.bindings[mr.ID].EventTime.OriginalOffset
		v.openFallback = true
	}
	events := slices.Clone(mr.Events)
	slices.SortStableFunc(events, func(a, b ReviewEvent) int { return s.event(a.ID).Compare(s.event(b.ID)) })
	for _, e := range events {
		at := s.event(e.ID)
		if !at.Before(cutoff) {
			break
		}
		switch e.Kind {
		case "ready":
			v.draft = false
			if v.ready.IsZero() || (v.openFallback && v.response.IsZero()) {
				v.ready, v.readyOffset, v.openFallback = at, s.bindings[e.ID].EventTime.OriginalOffset, false
			}
		case "draft":
			v.draft = true
		case "reviewers":
			v.reviewers = e.Reviewers
		case "merge":
			v.open, v.merged = false, at
		case "close":
			v.open = false
		case "reopen":
			v.open = true
		case "review", "comment":
			if v.open && !v.draft && v.response.IsZero() && e.ActorKind == "human" && e.Actor != mr.Author &&
				((mr.ReviewMode == "review" && e.Kind == "review") || (mr.ReviewMode == "comments" && e.Kind == "comment")) {
				v.response = at
			}
		}
	}
	return v
}

func (v mrSnapshot) confirmed(taskID string, cutoff time.Time) bool {
	for _, link := range v.mr.Links {
		if link.Status != "confirmed" || link.TaskID != taskID {
			continue
		}
		from, _ := time.Parse(time.RFC3339, link.From)
		to, _ := time.Parse(time.RFC3339, link.To)
		if from.Before(cutoff) && (to.IsZero() || !to.Before(cutoff)) {
			return true
		}
	}
	return false
}

func (w loadedWindow) mrSnapshots() []mrSnapshot {
	views := make([]mrSnapshot, 0, len(w.source.facts.MergeRequests))
	for _, mr := range w.source.facts.MergeRequests {
		views = append(views, w.source.snapshot(mr, w.to))
	}
	return views
}

func (w loadedWindow) activity(tasks *dataset.TaskFile, settings *dataset.Settings) ([]dataset.Expected, error) {
	views := w.mrSnapshots()
	out := w.queueMetrics(views)
	out = append(out, w.responsePercentiles(views)...)
	inOrg := map[string]bool{}
	for _, t := range tasks.Tasks {
		inOrg[t.ID] = t.OrganizationID == w.calc.org
	}
	linkedMerged := w.record("A18", "ratio")
	var linked int64
	for _, v := range views {
		if v.mr.LinkExempt || !in(v.merged, w.from, w.to) {
			continue
		}
		linkedMerged.object(v.mr.ID)
		if slices.ContainsFunc(v.mr.Links, func(l EvidenceLink) bool { return inOrg[l.TaskID] && v.confirmed(l.TaskID, w.to) }) {
			linked++
		}
	}
	out = append(out, w.result(linkedMerged.ratio(linked, int64(len(linkedMerged.rec.Cohort)))))
	links, err := w.taskLinks(tasks, settings, views)
	return append(out, links...), err
}

func (w loadedWindow) queueMetrics(views []mrSnapshot) []dataset.Expected {
	queue := w.record("A05", "merge_requests")
	assignment := w.record("A10", "ratio")
	reasons := map[string]*builder{}
	reasonNames := []string{"no_reviewer", "awaiting_response", "reviewer_unknown", "response_unknown"}
	for _, reason := range reasonNames {
		reasons[reason] = w.record("A05", "merge_requests").filter("reason", reason)
	}
	var out []dataset.Expected
	var unassigned int64
	for _, v := range views {
		if !v.open || v.draft {
			continue
		}
		if v.reviewers == nil {
			assignment.flag("reviewer_unknown")
		} else {
			assignment.object(v.mr.ID)
			if len(*v.reviewers) == 0 {
				unassigned++
			}
		}
		if !v.response.IsZero() {
			continue
		}
		reason := "awaiting_response"
		switch {
		case v.mr.ReviewMode == "unknown":
			reason = "response_unknown"
		case v.reviewers == nil:
			reason = "reviewer_unknown"
		case len(*v.reviewers) == 0:
			reason = "no_reviewer"
		}
		for _, b := range []*builder{queue, reasons[reason]} {
			b.object(v.mr.ID)
			if reason == "response_unknown" {
				b.flag("response_unknown")
				continue
			}
			v.waitInterval(b, w.to)
		}
		age := w.record("A06", "seconds").filter("merge_request", v.mr.ID).filter("response_kind", responseLabel(v.mr.ReviewMode))
		age.object(v.mr.ID)
		if reason == "response_unknown" {
			age.unmeasured("UNKNOWN", reason)
		} else {
			v.waitInterval(age, w.to)
			age.value(seconds(w.to.Sub(v.ready)))
		}
		out = append(out, w.result(age))
	}
	if len(assignment.rec.Cohort) == 0 && slices.Contains(assignment.rec.Flags, "reviewer_unknown") {
		assignment.unmeasured("UNKNOWN", "reviewer_unknown")
	} else {
		assignment.ratio(unassigned, int64(len(assignment.rec.Cohort)))
	}
	if len(queue.rec.Cohort) == len(reasons["response_unknown"].rec.Cohort) && len(queue.rec.Cohort) > 0 {
		queue.unmeasured("UNKNOWN", "response_unknown")
	} else {
		queue.value(int64(len(queue.rec.Cohort) - len(reasons["response_unknown"].rec.Cohort)))
		if len(reasons["response_unknown"].rec.Cohort) > 0 {
			queue.lowerBound(int64(len(queue.rec.Cohort) - len(reasons["response_unknown"].rec.Cohort)))
		}
	}
	out = append(out, w.result(queue), w.result(assignment))
	for _, reason := range reasonNames {
		b := reasons[reason]
		out = append(out, w.result(b.value(int64(len(b.rec.Cohort)))))
	}
	if len(out) == len(reasonNames)+2 {
		out = append(out, w.result(w.record("A06", "seconds").unmeasured(stateNotApplicable, "empty_queue")))
	}
	return out
}

func (v mrSnapshot) waitInterval(b *builder, to time.Time) {
	kind := "ready"
	if v.openFallback {
		b.flag("open_fallback")
		kind = "open_fallback"
	}
	b.objectInterval(v.mr.ID, kind, span{from: v.ready, to: to, offset: v.readyOffset})
}

func responseLabel(mode string) string {
	switch mode {
	case "review":
		return "human_review"
	case "comments":
		return "external_response"
	default:
		return "unknown"
	}
}

func (w loadedWindow) responsePercentiles(views []mrSnapshot) []dataset.Expected {
	var out []dataset.Expected
	for _, mode := range []string{"review", "comments"} {
		for _, q := range []struct {
			suffix string
			p      int
		}{{".p50", 50}, {".p85", 85}} {
			b := w.record("A07"+q.suffix, "seconds").filter("response_kind", responseLabel(mode))
			var samples []int64
			for _, v := range views {
				if v.mr.ReviewMode != mode || !in(v.response, w.from, w.to) {
					continue
				}
				b.object(v.mr.ID)
				v.waitInterval(b, v.response)
				samples = append(samples, seconds(v.response.Sub(v.ready)))
			}
			slices.Sort(samples)
			switch {
			case !slices.ContainsFunc(views, func(v mrSnapshot) bool { return v.mr.ReviewMode == mode && w.source.event(v.mr.ID).Before(w.to) }):
				b.unmeasured(stateNotEvaluated, "capability_unavailable")
			case len(samples) == 0:
				b.unmeasured(stateNotApplicable, "no_completed_responses")
			default:
				if len(samples) < 20 {
					b.flag("low_sample")
				}
				b.value(percentile(samples, q.p))
			}
			out = append(out, w.result(b))
		}
	}
	return out
}

func (w loadedWindow) taskLinks(tasks *dataset.TaskFile, settings *dataset.Settings, views []mrSnapshot) ([]dataset.Expected, error) {
	chain := w.record("A20", "ratio")
	merged := w.record("T28", "ratio")
	policy := make(map[string]map[string]bool)
	confirmed, _ := time.Parse(time.RFC3339, settings.Mapping.ConfirmedAt)
	if settings.OrganizationID == w.calc.org && !confirmed.IsZero() && !confirmed.After(w.calc.asOf) {
		for _, rule := range settings.Mapping.Rules {
			if rule.RuleKind == "code_required_type" && rule.Meaning == "code_required" {
				if policy[rule.InstanceID] == nil {
					policy[rule.InstanceID] = map[string]bool{}
				}
				policy[rule.InstanceID][rule.NativeRef] = true
			}
		}
	}
	if len(policy) == 0 {
		return []dataset.Expected{
			w.result(chain.unmeasured(stateNotEvaluated, "code_required_policy_missing")),
			w.result(merged.unmeasured(stateNotEvaluated, "code_required_policy_missing")),
		}, nil
	}
	mapped := mappings(settings)
	var hasChain, hasMerged int64
	for _, task := range tasks.Tasks {
		if task.OrganizationID != w.calc.org || len(policy[task.InstanceID]) == 0 {
			continue
		}
		eligible, err := w.eligibleTask(task, mapped[task.InstanceID], policy[task.InstanceID])
		if err != nil {
			return nil, err
		}
		if !eligible {
			continue
		}
		chain.object(task.ID)
		merged.object(task.ID)
		var linked, linkedMerged bool
		for _, v := range views {
			if !v.confirmed(task.ID, w.to) {
				continue
			}
			linked = true
			linkedMerged = linkedMerged || !v.merged.IsZero()
		}
		if linked {
			hasChain++
		}
		if linkedMerged {
			hasMerged++
		}
	}
	n := int64(len(chain.rec.Cohort))
	return []dataset.Expected{w.result(chain.ratio(hasChain, n)), w.result(merged.ratio(hasMerged, n))}, nil
}

func (w loadedWindow) eligibleTask(task dataset.Task, m *mapping, policy map[string]bool) (bool, error) {
	// Keep data known at the global revision, but replay only facts before the bucket end.
	atCutoff := task
	atCutoff.Events = nil
	t := timeline{}
	events, err := t.accepted(task.Events, w.calc.asOf)
	if err != nil {
		return false, fmt.Errorf("task %s: %w", task.ID, err)
	}
	for _, e := range events {
		if e.at.Before(w.to) {
			ev := e.raw
			ev.ObservedTime = nil
			atCutoff.Events = append(atCutoff.Events, ev)
		}
	}
	if len(atCutoff.Events) == 0 || t.conflict || t.invalid {
		return false, nil
	}
	replay, err := build(source{task: atCutoff}, m, w.to)
	if err != nil {
		return false, err
	}
	if !policy[replay.attrs.typ] {
		return false, nil
	}
	_, active := replay.openAt(w.to)
	return active || slices.ContainsFunc(replay.completions, func(e event) bool { return in(e.at, w.from, w.to) }), nil
}

func (w loadedWindow) dailyActivity() []dataset.Expected {
	type dayEvent struct {
		day         time.Time
		kind, actor string
	}
	groups := map[dayEvent]*builder{}
	add := func(id, kind, actor string) {
		at := w.source.event(id)
		if !in(at, w.from, w.to) {
			return
		}
		key := dayEvent{at.Truncate(24 * time.Hour), kind, actor}
		b := groups[key]
		if b == nil {
			day := w
			day.from, day.to = later(key.day, w.from), earlier(key.day.AddDate(0, 0, 1), w.to)
			b = day.record("A22", "events").filter("event_type", kind).filter("actor_kind", actor)
			groups[key] = b
		}
		b.object(id)
	}
	for _, mr := range w.source.facts.MergeRequests {
		add(mr.ID, "open", mr.AuthorKind)
		for _, e := range mr.Events {
			add(e.ID, e.Kind, e.ActorKind)
		}
	}
	for _, run := range w.source.facts.Runs {
		add(run.ID, "ci_run", "system")
		for _, job := range run.Jobs {
			for _, attempt := range job.Attempts {
				add(attempt.ID, "ci_attempt", "system")
			}
		}
	}
	out := make([]dataset.Expected, 0, len(groups))
	for _, b := range groups {
		out = append(out, w.result(b.value(int64(len(b.rec.Cohort)))))
	}
	if len(out) == 0 {
		out = append(out, w.result(w.record("A22", "events").value(0)))
	}
	return out
}
