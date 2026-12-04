package view

import (
	"cmp"
	"slices"
	"strings"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

type epicWorkflow struct {
	categories, statuses, resolutions map[string]string
	trackResolution                   bool
}

func epicWorkflowFor(mapping *entity.MappingVersion, instance entity.ID, categories map[string]string) epicWorkflow {
	out := epicWorkflow{categories: categories, statuses: make(map[string]string), resolutions: make(map[string]string)}
	if mapping == nil {
		return out
	}
	for i := range mapping.Rules {
		rule := &mapping.Rules[i]
		if rule.InstanceID != instance {
			continue
		}
		switch rule.Kind {
		case entity.RuleStatus:
			out.statuses[rule.NativeRef] = rule.Meaning
			out.trackResolution = out.trackResolution || rule.Meaning == entity.MeaningDone
		case entity.RuleResolution:
			out.resolutions[rule.NativeRef] = rule.Meaning
			out.trackResolution = true
		case entity.RuleIssueType, entity.RuleCodeRequiredType, entity.RuleSizeField, entity.RuleSizeValue,
			entity.RuleTeamField, entity.RuleTeamValue, entity.RuleBlockedFlag, entity.RuleAcceptanceGate,
			entity.RuleEpicField, entity.RuleBusinessEpicValue:
			continue
		}
	}
	return out
}

func (w epicWorkflow) completion(status, resolution *string) entity.EpicFlowCompletion {
	if status == nil {
		return entity.EpicCompletionUnknown
	}
	meaning, mapped := w.statuses[*status]
	if !mapped {
		meaning = w.categories[*status]
	}
	switch meaning {
	case entity.MeaningDone:
		if mapped || len(w.resolutions) != 0 {
			if resolution == nil {
				return entity.EpicCompletionUnknown
			}
			if *resolution != "" {
				meaning = w.resolutions[*resolution]
			}
		}
		return epicDoneMeaning(meaning)
	case entity.MeaningCancelled, entity.MeaningDuplicate:
		return entity.EpicCompletionTerminal
	case entity.MeaningIntake, entity.MeaningActive, entity.MeaningWait, entity.MeaningBlocked, "new", "indeterminate":
		return entity.EpicCompletionOpen
	default:
		return entity.EpicCompletionUnknown
	}
}

func epicDoneMeaning(meaning string) entity.EpicFlowCompletion {
	switch meaning {
	case entity.MeaningDone, entity.MeaningAccepted, entity.MeaningIgnored:
		return entity.EpicCompletionDone
	case entity.MeaningCancelled, entity.MeaningDuplicate:
		return entity.EpicCompletionTerminal
	default:
		return entity.EpicCompletionUnknown
	}
}

type epicWorkflowState struct{ status, resolution *string }

func (s *epicWorkflowState) field(native string) **string {
	if strings.EqualFold(native, "status") {
		return &s.status
	}
	return &s.resolution
}

func (w epicWorkflow) changes(task *entity.TaskVersion, input []entity.TaskEvent, snapshotAnchored bool) []entity.EpicFlowChange {
	var events []*entity.TaskEvent
	for i := range input {
		event := &input[i]
		if event.Kind == entity.TaskFieldChange && (strings.EqualFold(event.FieldNativeID, "status") ||
			w.trackResolution && strings.EqualFold(event.FieldNativeID, "resolution")) {
			events = append(events, event)
		}
	}
	slices.SortStableFunc(events, func(a, b *entity.TaskEvent) int {
		return cmp.Or(a.EventTime.Compare(b.EventTime), cmp.Compare(a.EventKey, b.EventKey))
	})
	var state epicWorkflowState
	for _, event := range events {
		value := state.field(event.FieldNativeID)
		if *value == nil {
			*value = new(taskRefKey(event.BeforeValue))
		}
	}
	if snapshotAnchored {
		if state.status == nil {
			state.status = &task.StatusNativeID
		}
		if state.resolution == nil {
			state.resolution = &task.ResolutionNative
		}
	}
	var out []entity.EpicFlowChange
	for i := 0; i < len(events); {
		first := events[i]
		before := w.completion(state.status, state.resolution)
		for i < len(events) && events[i].EventTime.Equal(first.EventTime) {
			event := events[i]
			value := state.field(event.FieldNativeID)
			if taskRefKey(*value) != taskRefKey(event.BeforeValue) {
				before = entity.EpicCompletionUnknown
			}
			*value = new(taskRefKey(event.AfterValue))
			i++
		}
		out = append(out, entity.EpicFlowChange{
			At: first.EventTime, EventID: first.ID, EventKey: first.EventKey,
			Status: &entity.EpicFlowStatusChange{Before: before, After: w.completion(state.status, state.resolution)},
		})
	}
	return out
}
