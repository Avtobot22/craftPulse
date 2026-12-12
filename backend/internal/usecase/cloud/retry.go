package cloud

import (
	"errors"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// ArchiveRetry applies only before the worker has started processing the archive.
// Rate limits are handled separately using the source's reset time.
func ArchiveRetry(err error, attempt int, now time.Time) (time.Time, bool) {
	ae, ok := errors.AsType[*entity.AdapterError](err)
	if !ok || attempt < 1 || attempt >= 3 {
		return time.Time{}, false
	}
	transient := ae.Class == entity.CallSource && (ae.Code == entity.SourceTimeout || ae.Code == "unavailable") ||
		ae.Class == entity.CallAdapterUnavailable && (ae.Code == entity.AdapterTimeout || ae.Code == entity.AdapterUnreachable)
	if !transient {
		return time.Time{}, false
	}
	until := now.Add(max(time.Duration(attempt)*time.Minute, ae.RetryAfter))
	if ae.RetryAt != nil && ae.RetryAt.After(until) {
		until = *ae.RetryAt
	}
	return until, true
}
