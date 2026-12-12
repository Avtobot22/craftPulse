package normalize

import (
	"context"
	"fmt"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func (r *Repo) LinkMRVersions(ctx context.Context, org entity.ID, filter entity.LinkMRFilter) ([]entity.MRVersion, error) {
	rows, err := r.q(ctx).LinkMRVersions(ctx, LinkMRVersionsParams{OrganizationID: uuid.UUID(org), Areas: ids(filter.Areas), MrIds: ids(filter.MRIDs), TaskKeys: filter.TaskKeys, PullUrls: filter.PullURLs, Repositories: ids(filter.Repositories)})
	if err != nil {
		return nil, fmt.Errorf("normalize: link MR versions: %w", err)
	}
	return mapMRVersions(rows), nil
}

func (r *Repo) LinkTaskVersions(ctx context.Context, org entity.ID, areas []entity.ID, keys []string) ([]entity.TaskVersion, error) {
	rows, err := r.q(ctx).LinkTaskVersions(ctx, LinkTaskVersionsParams{OrganizationID: uuid.UUID(org), Areas: ids(areas), Keys: keys})
	if err != nil {
		return nil, fmt.Errorf("normalize: link task versions: %w", err)
	}
	return taskVersions(rows), nil
}

func (r *Repo) GitHubPullTasks(ctx context.Context, org entity.ID, areas, mrs []entity.ID) ([]entity.GitHubPullTask, error) {
	rows, err := r.q(ctx).GitHubPullTasks(ctx, GitHubPullTasksParams{OrganizationID: uuid.UUID(org), Areas: ids(areas), MrIds: ids(mrs), Prefix: envelope.JiraPullFieldPrefix})
	if err != nil {
		return nil, fmt.Errorf("normalize: resolve Jira pull request fields: %w", err)
	}
	out := make([]entity.GitHubPullTask, len(rows))
	for i, row := range rows {
		out[i] = entity.GitHubPullTask{
			Task: entity.ID(row.TaskID), MR: entity.ID(row.MrID), TaskArea: entity.ID(row.AreaID), Field: row.FieldID, URL: row.Url,
			Record: entity.RecordRef{ReceiptID: entity.ID(row.ReceiptID), RecordNo: int(row.RecordNo)},
		}
	}
	return out, nil
}
