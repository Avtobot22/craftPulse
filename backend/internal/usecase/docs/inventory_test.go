package docs

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestDocumentServices(t *testing.T) {
	a, b := entity.ID{1}, entity.ID{2}
	roots := []entity.DocumentationRoot{{ServiceID: a, PathPrefix: "api"}, {ServiceID: b, PathPrefix: "api/spec.yaml"}, {ServiceID: b, PathPrefix: "api"}}
	doc := entity.DocumentVersion{Format: "openapi", Path: "api/spec.yaml"}
	ids, bound := documentServices(&doc, roots, []entity.ID{a, b}, entity.ID{})
	require.True(t, bound)
	require.Equal(t, []entity.ID{a, b}, ids)
	ids, bound = documentServices(&doc, roots, nil, entity.ID{})
	require.True(t, bound)
	require.Empty(t, ids)
	ids, _ = documentServices(&doc, roots, []entity.ID{a}, entity.ID{})
	require.Equal(t, []entity.ID{a}, ids)
	doc.Path = "api2/spec.yaml"
	ids, bound = documentServices(&doc, roots, []entity.ID{a, b}, entity.ID{})
	require.False(t, bound)
	require.Empty(t, ids)
}
