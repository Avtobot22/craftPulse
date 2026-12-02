package view

import (
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestRevisionSourceNamesUseVisibleUnambiguousAreas(t *testing.T) {
	t.Parallel()
	visible, hidden, shared := entity.ID{1}, entity.ID{2}, entity.ID{3}
	first, second, third, fourth := entity.ID{11}, entity.ID{12}, entity.ID{13}, entity.ID{14}
	connections := []entity.SourceConnection{
		{ID: first, Name: "Основной трекер", Areas: []entity.ID{visible}},
		{ID: second, Name: "Личный проект", Areas: []entity.ID{hidden}},
		{ID: third, Name: "Общий трекер", Areas: []entity.ID{shared}},
		{ID: fourth, Name: "Другой токен трекера", Areas: []entity.ID{shared}},
	}
	wanted := map[string]bool{first.String(): true, second.String(): true, third.String(): true}
	scope := entity.GrantScope(entity.ScopeGrant{Areas: []entity.ID{visible, shared}}) //nolint:forbidigo // Test an already-checked scope.
	assert.Equal(t, map[string]string{first.String(): "Основной трекер"}, visibleRevisionSourceNames(wanted, scope, connections))
}
