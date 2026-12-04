package entity

// ScopedMetric is an on-demand metric over the source objects visible to the caller.
type ScopedMetric struct {
	SeriesPoint
	Group    string
	Evidence []ScopedMetricEvidence
}

type ScopedMetricEvidence struct {
	ID    ID
	Label string
	URL   *string
}
