package expect

import (
	"encoding/json"
	"strconv"
	"time"

	"github.com/Avtobot22/craftPulse/demo-dataset/dataset"
)

type loadedWindow struct {
	source   *loadedSource
	calc     calc
	step     string
	asOfView bool
	from, to time.Time
	run      string
}

func (s *loadedSource) records(tasks *dataset.TaskFile, settings *dataset.Settings) ([]dataset.Expected, error) {
	asOf, _ := time.Parse(time.RFC3339, s.manifest.AsOf)
	from, _ := time.Parse(time.RFC3339, s.manifest.Backfill.From)
	to, _ := time.Parse(time.RFC3339, s.manifest.Backfill.To)
	c := calc{org: s.manifest.OrganizationID, asOf: asOf, period: dataset.Window{
		From: from.UTC().Format(time.RFC3339), To: to.UTC().Format(time.RFC3339),
	}}
	period := loadedWindow{source: s, calc: c, step: "period", from: from.UTC(), to: to.UTC()}
	out, err := period.records(tasks, settings)
	if err != nil {
		return nil, err
	}
	if to.Before(asOf) && s.facts.Provider != "jenkins" {
		snapshot := period
		snapshot.to, snapshot.asOfView = asOf, true
		out = append(out, snapshot.queueMetrics(snapshot.mrSnapshots())...)
	}
	out = append(out, period.dailyActivity()...)
	for _, run := range s.facts.Runs {
		if !in(s.runTime(run), from, to) {
			continue
		}
		w := period
		w.run = run.ID
		out = append(out, w.ci([]ObservedRun{run})...)
		out = append(out, w.reportMetrics(run)...)
	}
	for _, step := range []string{"week", "month"} {
		for _, bounds := range c.buckets(step) {
			w := loadedWindow{source: s, calc: c, step: step, from: bounds[0], to: bounds[1]}
			records, err := w.records(tasks, settings)
			if err != nil {
				return nil, err
			}
			out = append(out, records...)
		}
	}
	return out, nil
}

func (w loadedWindow) records(tasks *dataset.TaskFile, settings *dataset.Settings) ([]dataset.Expected, error) {
	var runs []ObservedRun
	for _, run := range w.source.facts.Runs {
		if in(w.source.runTime(run), w.from, w.to) {
			runs = append(runs, run)
		}
	}
	out := w.ci(runs)
	if w.source.facts.Provider == "jenkins" {
		return out, nil
	}
	activity, err := w.activity(tasks, settings)
	return append(out, activity...), err
}

func (w loadedWindow) record(metric, unit string) *builder {
	m := &w.source.manifest
	b := w.calc.record(metric, w.step, w.from, w.to, slice{}, unit)
	b.rec.Scope = map[string]string{"organization_id": m.OrganizationID, "instance_id": m.InstanceID, "provider": w.source.facts.Provider}
	b.id(m.InstanceID).id(w.source.facts.Provider)
	if w.asOfView {
		b.filter("view", "as_of")
	}
	if w.run != "" {
		b.filter("run", w.run)
	}
	return b
}

func (w loadedWindow) result(b *builder) dataset.Expected {
	if w.source.manifest.Completeness != "complete" {
		b.flag("source_history_" + w.source.manifest.Completeness)
		if b.rec.State == stateAssessed || b.rec.State == stateNotApplicable {
			b.rec.State = "PROVISIONAL"
		}
	}
	return b.done()
}

func (b *builder) unmeasured(state, reason string) *builder {
	b.rec.State, b.rec.Value, b.rec.Numerator, b.rec.Denominator = state, nil, nil, nil
	return b.flag(reason)
}

func (b *builder) lowerBound(n int64) *builder {
	b.rec.State, b.rec.Value = stateBounded, nil
	b.rec.Conditions = []dataset.Condition{{Op: "ge", Value: json.Number(strconv.FormatInt(n, 10))}}
	return b
}
