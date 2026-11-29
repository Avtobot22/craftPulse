package expect

import (
	"fmt"
	"time"

	"github.com/Avtobot22/craftPulse/demo-dataset/dataset"
)

type docCohorts struct {
	roots, documents, markdown, owned, links, broken, specs, valid []string
}

func (d *docCohorts) add(repo dataset.Repository) {
	for _, root := range repo.DocRoots {
		d.roots = append(d.roots, repo.ID+":"+root)
	}
	for _, doc := range repo.Documents {
		d.documents = append(d.documents, doc.ID)
		if doc.Format == dataset.FormatMarkdown {
			d.markdown = append(d.markdown, doc.ID)
			if doc.Owner != "" {
				d.owned = append(d.owned, doc.ID)
			}
		}
		if doc.SpecValid != nil {
			d.specs = append(d.specs, doc.ID)
			if *doc.SpecValid {
				d.valid = append(d.valid, doc.ID)
			}
		}
		for i, link := range doc.Links {
			id := fmt.Sprintf("%s:%d:%s@%d", doc.ID, link.Line, link.Target, i+1)
			d.links = append(d.links, id)
			if link.Broken != "" {
				d.broken = append(d.broken, id)
			}
		}
	}
}

func demoDocRecords(repos *dataset.RepoFile) []dataset.Expected {
	asOf, _ := time.Parse(time.RFC3339, repos.AsOf)
	overall := calc{org: "dataset", asOf: asOf, period: repos.Period}
	var records []dataset.Expected
	var all docCohorts
	for _, repo := range repos.Repositories {
		c := calc{org: repo.OrganizationID, asOf: asOf, period: repos.Period}
		var docs docCohorts
		docs.add(repo)
		all.add(repo)
		scope := map[string]string{"organization_id": repo.OrganizationID, "repository_id": repo.ID, "sha": repo.Head}
		records = append(records, docs.records(c, scope, repo.ID)...)
	}
	return append(records, all.records(overall, map[string]string{"dataset": "git_documentation"}, "all-repositories")...)
}

func (d docCohorts) records(c calc, scope map[string]string, suffix string) []dataset.Expected {
	record := func(metric, unit string) *builder {
		b := c.periodRecord(metric, unit).id(suffix)
		b.rec.Scope = scope
		return b
	}
	roots := record("D01", "roots").filter("measure", "roots")
	docs := record("D01", "documents").filter("measure", "read")
	for _, id := range d.roots {
		roots.object(id)
	}
	for _, id := range d.documents {
		docs.object(id)
	}
	return []dataset.Expected{
		roots.value(int64(len(d.roots))).done(),
		docs.value(int64(len(d.documents))).done(),
		docRatio(record("D01", "ratio").filter("measure", "coverage"), d.documents, d.documents),
		docRatio(record("D03", "ratio").filter("measure", "doc_owners"), d.markdown, d.owned),
		docRatio(record("D10", "ratio"), d.links, d.broken),
		docRatio(record("D24", "ratio"), d.specs, d.valid),
	}
}

func docRatio(b *builder, cohort, matched []string) dataset.Expected {
	b.rec.Cohort = append(b.rec.Cohort, cohort...)
	b.rec.Breakdown = newBreakdown(len(cohort), matched, nil, nil)
	return b.ratio(int64(len(matched)), int64(len(cohort))).done()
}
