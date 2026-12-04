package view

import (
	"sort"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

type epicFlowState[T ~string] struct {
	value  T
	source entity.ID
}

type epicFlowTransition[T ~string] struct {
	at            time.Time
	before, after T
	source        entity.ID
	ambiguous     bool
}

type epicFlowTrack[T ~string] []epicFlowTransition[T]

func (t *epicFlowTrack[T]) add(change *entity.EpicFlowChange, before, after T) {
	track := *t
	i := len(track) - 1
	if i < 0 || !track[i].at.Equal(change.At) {
		track = append(track, epicFlowTransition[T]{at: change.At, before: before, after: after, source: change.EventID})
		*t = track
		return
	}
	last := &track[i]
	if last.ambiguous {
		return
	}
	// Prefer one compatible record with both endpoints. Two incomplete records
	// from the same instant do not establish the order between them.
	improves := last.before == "" && before != "" || last.after == "" && after != ""
	loses := last.before != "" && before == "" || last.after != "" && after == ""
	if conflictingEpicValues(last.before, before) || conflictingEpicValues(last.after, after) || improves && loses {
		last.before, last.after, last.ambiguous = "", "", true
		return
	}
	if improves {
		last.before, last.after, last.source = before, after, change.EventID
	}
}

// at only propagates observations through a range confirmed continuous by the
// tracker. An event proves its own endpoints even outside that range. The
// snapshot is an endpoint only when the caller can prove continuity to it.
func (t epicFlowTrack[T]) at(at time.Time, after bool, history entity.Period, snapshot T) epicFlowState[T] {
	right := sort.Search(len(t), func(i int) bool { return !t[i].at.Before(at) })
	left := right - 1
	if right < len(t) && t[right].at.Equal(at) {
		point := &t[right]
		value := point.before
		if after {
			value = point.after
			left, right = right, right+1
		}
		if point.ambiguous || value != "" {
			return epicFlowState[T]{value: value, source: point.source}
		}
	}
	if history.From == nil || !epicEvidenceAt(history, at, after) {
		return epicFlowState[T]{}
	}
	var prev, next epicFlowState[T]
	if left >= 0 && epicEvidenceAt(history, t[left].at, true) {
		prev = epicFlowState[T]{value: t[left].after, source: t[left].source}
	}
	if right == len(t) {
		next.value = snapshot
	} else if epicEvidenceAt(history, t[right].at, false) {
		next = epicFlowState[T]{value: t[right].before, source: t[right].source}
	}
	if conflictingEpicValues(prev.value, next.value) {
		return epicFlowState[T]{}
	}
	if prev.value != "" {
		return prev
	}
	return next
}

func conflictingEpicValues[T ~string](a, b T) bool {
	return a != "" && b != "" && a != b
}
