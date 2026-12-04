package entity

// GitHistory describes the bounded window ending at the analyzed commit's timestamp.
type GitHistory struct {
	SHA     string              `json:"sha"`
	End     int64               `json:"end"`
	Partial bool                `json:"partial"`
	Reason  string              `json:"reason,omitempty"`
	Rows    []GitHistoryMeasure `json:"rows"`
	Reverts []GitRevert         `json:"reverts"`
}

type GitHistoryMeasure struct {
	ID       string               `json:"id"`
	Measure  string               `json:"measure"`
	Days     int                  `json:"days"`
	Value    *float64             `json:"value"`
	Samples  int                  `json:"samples"`
	Missing  int                  `json:"missing"`
	Evidence []GitHistoryEvidence `json:"evidence"`
}

type GitHistoryEvidence struct {
	Path       string   `json:"path,omitempty"`
	OtherPath  string   `json:"other_path,omitempty"`
	SHA        string   `json:"sha,omitempty"`
	RelatedSHA string   `json:"related_sha,omitempty"`
	Detail     string   `json:"detail,omitempty"`
	Value      *float64 `json:"value,omitempty"`
}

type GitRevert struct {
	SHA      string `json:"sha"`
	Original string `json:"original"`
	Fix      string `json:"fix,omitempty"`
	Path     string `json:"path"`
}

func ValidHistoryMeasure(id, measure string) bool {
	switch id {
	case "A01":
		return measure == "human" || measure == "bot" || measure == "unknown" || measure == "merge"
	case "A02":
		return measure == "files"
	case "A03":
		return measure == "added" || measure == "deleted" || measure == "binary"
	case "A04":
		return measure == "active_weeks"
	case "A17":
		return measure == "top_1" || measure == "top_3"
	case "C18":
		return measure == "touches" || measure == "churn"
	case "C19":
		return measure == "top_decile"
	case "C20":
		return measure == "hotspots"
	case "C21":
		return measure == "coupled_pairs"
	case "C23":
		return measure == "highest_file_share"
	}
	return false
}
