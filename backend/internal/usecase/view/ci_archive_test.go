package view

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

type archiveCIAuth struct{ err error }

func (a archiveCIAuth) Authorize(_ context.Context, _ entity.Subject, request entity.AccessRequest) (entity.Scope, error) {
	if request.Action != "ci.read" {
		return entity.Scope{}, entity.ErrForbidden
	}
	return entity.Scope{}, a.err
}

type archiveCIRights struct{ visibleArea entity.ID }

func (a archiveCIRights) Decide(_ context.Context, _ entity.Subject, _ entity.Scope, _ entity.SourceQuery) (entity.Scope, error) {
	return entity.GrantScope(entity.ScopeGrant{Areas: []entity.ID{a.visibleArea}}), nil //nolint:forbidigo // Test an already-checked scope.
}

type archiveCILinks struct {
	CodeLinks

	edges []entity.LinkEdge
}

func (l archiveCILinks) MREdgesAt(context.Context, entity.ID, []entity.ID, int64) ([]entity.LinkEdge, error) {
	return l.edges, nil
}

type archiveCIFacts struct {
	CodeFacts

	ends []entity.LinkEnd
	runs map[entity.ID]entity.CIRunVersion
}

func (f archiveCIFacts) CurrentObjects(context.Context, entity.ID, []entity.ID) ([]entity.LinkEnd, error) {
	return f.ends, nil
}

func (f archiveCIFacts) CIRunVersionsAt(_ context.Context, _ entity.Scope, _ entity.ID, ids []entity.ID, _ int64) ([]entity.CIRunVersion, error) {
	rows := make([]entity.CIRunVersion, 0, len(ids))
	for _, id := range ids {
		rows = append(rows, f.runs[id])
	}
	return rows, nil
}

func TestArchiveRunLinksRequireCIAccessAndCurrentHead(t *testing.T) {
	mrID, visibleArea, hiddenArea := entity.ID(uuid.New()), entity.ID(uuid.New()), entity.ID(uuid.New())
	exact, old, hidden := entity.ID(uuid.New()), entity.ID(uuid.New()), entity.ID(uuid.New())
	const head, oldHead = "current-sha", "previous-sha"
	mr := &entity.MRVersion{MRID: mrID, HeadSHA: head, AreaID: visibleArea}
	facts := archiveCIFacts{
		ends: []entity.LinkEnd{
			{ID: exact, AreaID: visibleArea, Kind: entity.ObjectCIRun, NativeID: "year-run-current"},
			{ID: old, AreaID: visibleArea, Kind: entity.ObjectCIRun, NativeID: "year-run-old"},
			{ID: hidden, AreaID: hiddenArea, Kind: entity.ObjectCIRun, NativeID: "year-run-hidden"},
		},
		runs: map[entity.ID]entity.CIRunVersion{
			exact:  {RunID: exact, SHA: head, AreaID: visibleArea},
			old:    {RunID: old, SHA: oldHead, AreaID: visibleArea},
			hidden: {RunID: hidden, SHA: head, AreaID: hiddenArea},
		},
	}
	links := archiveCILinks{}
	for _, id := range []entity.ID{exact, old, hidden} {
		links.edges = append(links.edges, entity.LinkEdge{
			From: mrID, To: id, Type: entity.LinkMRRun, Status: entity.LinkConfirmed,
		})
	}
	u := New(Deps{
		Access: archiveCIAuth{}, Code: facts, CodeLinks: links,
		SourceRights: archiveCIRights{visibleArea: visibleArea},
	})

	got, _, err := u.mrRunEvidence(t.Context(), entity.Subject{}, mr, 10)
	require.NoError(t, err)
	require.Len(t, got, 1)
	require.Equal(t, exact, got[0].To.ID)
	require.Equal(t, "#year-run-current", *got[0].To.DisplayKey)

	u.d.Access = archiveCIAuth{err: entity.ErrForbidden}
	got, _, err = u.mrRunEvidence(t.Context(), entity.Subject{}, mr, 10)
	require.NoError(t, err)
	require.Empty(t, got)
}
