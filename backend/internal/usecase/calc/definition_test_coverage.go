package calc

var _testCoverageDefinitions = []Definition{
	{
		ID: "I19", Version: 1, Name: "Test outcomes", Unit: UnitCount, CatalogRef: _ciCatalog + "i19",
		Formula: "passed, failed, error, skipped, distinct test cases and executions; separately by suite, configuration and attempt",
		Roles:   _ciRoles, Inputs: _ciInputs, Parameters: map[string]any{"group_by": []string{"suite", "config_fingerprint", "attempt_id"}},
	},
	{
		ID: "I25", Version: 1, Name: "Line coverage", Unit: UnitRatio, CatalogRef: _ciCatalog + "i25",
		Formula: "covered executable lines / executable lines in the report scope",
		Roles:   _ciRoles, Inputs: _ciInputs, Parameters: map[string]any{"coverage_kind": "line"},
	},
	{
		ID: "I26", Version: 1, Name: "Branch coverage", Unit: UnitRatio, CatalogRef: _ciCatalog + "i26",
		Formula: "covered branches / reported branches, only where branch data was reported",
		Roles:   _ciRoles, Inputs: _ciInputs, Parameters: map[string]any{"coverage_kind": "branch"},
	},
}

var _monthlyTestDefinitions = []Definition{
	{
		ID: "I21", Version: 1, Name: "Test execution failure rate", Unit: UnitRatio, CatalogRef: _ciCatalog + "i21",
		Formula: "failed or errored executions / non-skipped executions per stable test case and CI configuration in the UTC month; distinct runs alongside",
		Roles:   _ciRoles, Inputs: _ciInputs,
	},
	{
		ID: "I22", Version: 1, Name: "Test duration distribution", Unit: UnitSeconds, CatalogRef: _ciCatalog + "i22",
		Formula: "nearest-rank p50, p95 and maximum of reported non-skipped execution times by test case and configuration; the monthly API transports milliseconds",
		Roles:   _ciRoles, Inputs: _ciInputs,
	},
	{
		ID: "I30", Version: 1, Name: "Availability of per-test code measurements", Unit: UnitRatio, CatalogRef: _ciCatalog + "i30",
		Formula: "distinct cases with at least one unambiguously matched file with executed lines / distinct observed cases in the same scope and UTC month",
		Roles:   _ciRoles, Inputs: _ciInputs,
	},
}
