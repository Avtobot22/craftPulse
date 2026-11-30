package connect

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo"
	"github.com/Avtobot22/craftPulse/backend/pkg/clock"
)

type authConnectionRepo struct {
	repo.ConnectRepo
	current entity.Connection
}

func (r authConnectionRepo) LockConnection(context.Context, entity.ID, entity.ID) (entity.Connection, error) {
	return r.current, nil
}

type authTx struct{ repo.Transactor }

func (authTx) InOrgTx(ctx context.Context, _ entity.ID, run func(context.Context) error) error {
	return run(ctx)
}

func TestAuthFromSupersededConfigurationIsRetryable(t *testing.T) {
	t.Parallel()
	at := time.Date(2026, 11, 30, 8, 0, 0, 0, time.UTC)
	before := entity.Connection{RowVersion: 1, Status: entity.ConnectionActive}
	after := before
	after.RowVersion++
	after.CredentialsSetAt = &at
	u := New(Deps{Repo: authConnectionRepo{current: after}, Tx: authTx{}, Clock: clock.NewManual(at)})

	err := u.settle(t.Context(), before, &entity.AdapterError{Class: entity.CallSource, Code: entity.SourceAuth})
	var f *entity.AdapterError
	require.ErrorAs(t, err, &f)
	assert.Equal(t, entity.CallSource, f.Class)
	assert.Equal(t, "unavailable", f.Code)
}
