package cloud

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestArchiveRetry(t *testing.T) {
	t.Parallel()
	now := time.Unix(1000, 0)
	for _, failure := range []*entity.AdapterError{
		{Class: entity.CallSource, Code: entity.SourceTimeout},
		{Class: entity.CallSource, Code: "unavailable"},
		{Class: entity.CallAdapterUnavailable, Code: entity.AdapterTimeout},
		{Class: entity.CallAdapterUnavailable, Code: entity.AdapterUnreachable},
	} {
		err := fmt.Errorf("snapshot: %w", failure)
		for attempt := 1; attempt <= 2; attempt++ {
			at, retry := ArchiveRetry(err, attempt, now)
			require.True(t, retry)
			require.Equal(t, now.Add(time.Duration(attempt)*time.Minute), at)
		}
		_, retry := ArchiveRetry(err, 3, now)
		require.False(t, retry)
	}
	for _, err := range []error{
		nil, context.Canceled,
		&entity.AdapterError{Class: entity.CallSource, Code: "invalid_response"},
		&entity.AdapterError{Class: entity.CallSource, Code: entity.SourceAuth},
		&entity.AdapterError{Class: entity.CallSource, Code: entity.SourceRateLimited},
		&entity.AdapterError{Class: entity.CallAdapterUnavailable, Code: entity.AdapterKeyRejected},
	} {
		_, retry := ArchiveRetry(err, 1, now)
		require.False(t, retry)
	}
	later := now.Add(5 * time.Minute)
	err := &entity.AdapterError{Class: entity.CallSource, Code: entity.SourceTimeout, RetryAfter: 3 * time.Minute}
	at, retry := ArchiveRetry(err, 1, now)
	require.True(t, retry)
	require.Equal(t, now.Add(3*time.Minute), at)
	err.RetryAt = &later
	at, retry = ArchiveRetry(err, 1, now)
	require.True(t, retry)
	require.Equal(t, later, at)
}
