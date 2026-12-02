package view

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestDocumentCheckCountsKeepsPartialEvidenceSeparate(t *testing.T) {
	var counts entity.DocumentCheckCounts
	at := time.Now()
	for _, tc := range []struct {
		doc  entity.ServiceDocument
		want string
	}{
		{entity.ServiceDocument{}, "unchecked"},
		{entity.ServiceDocument{LastCheckedAt: &at, OpenViolations: new(0)}, "incomplete"},
		{entity.ServiceDocument{LastCheckedAt: &at, OpenViolations: new(1)}, "findings"},
		{entity.ServiceDocument{LastCheckedAt: &at, OpenViolations: new(0), CheckComplete: true}, "clear"},
	} {
		require.Equal(t, tc.want, countDocumentCheck(&counts, &tc.doc))
	}
	require.Equal(t, entity.DocumentCheckCounts{Unchecked: 1, Incomplete: 1, Findings: 1, Clear: 1}, counts)
}
