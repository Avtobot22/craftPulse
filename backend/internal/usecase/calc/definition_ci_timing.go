package calc

var ciTimingDefinitions = []Definition{
	{
		ID: "I11", Version: 1, Name: "CI elapsed time", Unit: UnitSeconds, CatalogRef: _ciCatalog + "i11",
		Estimators: []string{"wall:p50", "wall:p85", "wall:p95", "end_to_end:p50", "end_to_end:p85", "end_to_end:p95"},
		Formula:    "nearest-rank quantiles of root pipeline finished_at minus started_at (wall), and finished_at minus provider created_at (end-to-end)" + _ciCohort,
		Roles:      _ciRoles, Inputs: _ciInputs,
	},
	{
		ID: "I12", Version: 2, Name: "Runner queue", Unit: UnitSeconds, CatalogRef: _ciCatalog + "i12",
		Estimators: []string{EstimatorP50, EstimatorP85, _estimatorP95},
		Formula:    "nearest-rank quantiles of provider-measured runner queue seconds of started non-skipped attempts with an observed finish; the job creation clock is not used as the queue clock" + _ciCohort,
		Roles:      _ciRoles, Inputs: _ciInputs,
	},
	{
		ID: "I13", Version: 2, Name: "CI execution consumption", Unit: UnitSeconds, CatalogRef: _ciCatalog + "i13",
		Estimators: []string{"first_attempts", "retries", "total"},
		Formula:    "sum of supplied execution seconds of completed non-skipped attempts, including concurrent jobs; GitHub retries count prior executions of the same job in complete histories and incomplete observations produce a lower bound" + _ciCohort,
		Roles:      _ciRoles, Inputs: _ciInputs,
	},
	{
		ID: "I15", Version: 1, Name: "Time to first required failure", Unit: UnitSeconds, CatalogRef: _ciCatalog + "i15",
		Estimators: []string{EstimatorP50, EstimatorP85, _estimatorP95},
		Formula:    "first required attempt failure time minus provider run creation, over stand-alone runs with complete ordered attempts and known optional-job semantics; no observed failure is excluded" + _ciCohort,
		Roles:      _ciRoles, Inputs: _ciInputs,
	},
	{
		ID: "I16", Version: 1, Name: "Time to green", Unit: UnitSeconds, CatalogRef: _ciCatalog + "i16",
		Estimators: []string{EstimatorP50, EstimatorP85, _estimatorP95, "censored"},
		Formula:    "the first instant when all observed required jobs of a natively successful stand-alone run are simultaneously green, minus run start; retry starts reset job state. Runs without green are censored separately" + _ciCohort,
		Roles:      _ciRoles, Inputs: _ciInputs,
	},
}

var scheduledCIDefinition = Definition{
	ID: "I17", Version: 1, Name: "Scheduled CI duration and outcomes", Unit: UnitSeconds,
	CatalogRef: _ciCatalog + "i17", Estimators: []string{EstimatorP50, EstimatorP85, _estimatorP95},
	Formula: "wall-time nearest-rank percentiles and native result counts for explicitly scheduled runs, grouped by source, workflow, branch and observed job/configuration set; incomplete job sets have a separate count",
	Roles:   _ciRoles, Inputs: _ciInputs,
}
