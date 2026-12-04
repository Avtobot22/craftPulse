package calc

const (
	_securityCatalog    = "docs/product/metrics/security.md#"
	_estFindingNew      = "new"
	_estFindingKept     = "persisting"
	_estFindingObserved = "newly_observed"
	_estActive          = "active"
	_estExpired         = "expired"
)

var (
	_findingInputs    = []string{InputDefinition, "finding_report", "decision"}
	_comparisonInputs = []string{InputDefinition, "finding_report", "finding_comparison", "decision"}
	_findingRoles     = []string{"numerator", "excluded", "missing"}
	_deltaEstimators  = []string{_estFindingNew, _estFindingKept, _estFindingObserved}
	_exceptionStates  = []string{_estActive, _estExpired}
)

var _findingDefinitions = []Definition{
	lifecycleDefinition("C24", "Age of open code findings", UnitSeconds, "as of minus first canonical observation, nearest-rank p50, p90 and oldest open code finding", EstimatorP50, "p90", "oldest"),
	lifecycleDefinition("C25", "Net code findings backlog movement", UnitCount, "new and reopened code findings minus verified resolutions on comparable reports of the default branch during the window; triage, moves and changed settings shown separately", "net", "new", "resolved", "newly_observed", "settings_changed", "moved", "accepted_risk", "false_positive", "not_applicable"),
	lifecycleDefinition("S31", "Age of open security findings", UnitSeconds, "as of minus first canonical observation; nearest-rank p50 and p90 by finding kind and native severity", EstimatorP50, "p90"),
	lifecycleDefinition("S32", "Time to verified security fix", UnitSeconds, "verified resolution in a complete comparable default-branch report in the window minus first canonical observation; p50 and p85", EstimatorP50, EstimatorP85),
	lifecycleDefinition("S33", "Time to first human decision", UnitSeconds, "first audited human approval or rejection on an explicit finding decision minus first canonical observation; decisions in the window, p50 and p85", EstimatorP50, EstimatorP85),
	lifecycleDefinition("S36", "Reopened security findings", UnitCount, "distinct canonical findings detected again in a comparable complete default-branch report after a verified resolution"),
	lifecycleDefinition("S37", "Audited security triage dispositions", UnitRatio, "findings by latest explicit disposition approved in the window / findings with an explicitly approved disposition", "false_positive", "accepted_risk", "not_applicable", "confirmed"),
	{
		ID: "C11", Version: 1, Name: "Applicable code findings", Unit: UnitCount, CatalogRef: _codeCatalog + "c11",
		Formula: "distinct applicable code identities on the current head; evidence preserves class, rule, native severity and location",
		Roles:   _findingRoles, Inputs: _findingInputs,
	},
	{
		ID: "C12", Version: 1, Name: "New and persisting code findings", Unit: UnitCount, CatalogRef: _codeCatalog + "c12",
		Formula:    "new and persisting applicable identities on comparable head and base; without comparison the head is newly observed",
		Estimators: _deltaEstimators, Roles: _findingRoles, Inputs: _comparisonInputs,
	},
	{
		ID: "C13", Version: 1, Name: "Resolved code findings", Unit: UnitCount, CatalogRef: _codeCatalog + "c13",
		Formula: "applicable identities found on the comparable base and confirmed absent by the complete matching head scan",
		Roles:   _findingRoles, Inputs: _comparisonInputs,
	},
	{
		ID: "C26", Version: 1, Name: "Code exceptions", Unit: UnitCount, CatalogRef: _codeCatalog + "c26",
		Formula:    "distinct active code exceptions affecting the scope and expired approvals in a separate estimate",
		Estimators: _exceptionStates, Roles: _collectedRoles, Inputs: []string{InputDefinition, "decision"},
	},
	{
		ID: "S10", Version: 1, Name: "New and persisting security findings", Unit: UnitCount, CatalogRef: _securityCatalog + "s10",
		Formula:    "new and persisting applicable security identities on comparable head and base; without comparison the head is newly observed",
		Estimators: _deltaEstimators, Roles: _findingRoles, Inputs: _comparisonInputs,
	},
	{
		ID: "S11", Version: 1, Name: "Resolved security findings", Unit: UnitCount, CatalogRef: _securityCatalog + "s11",
		Formula: "applicable security identities found on the comparable base and confirmed absent by the complete matching head scan",
		Roles:   _findingRoles, Inputs: _comparisonInputs,
	},
	{
		ID: "S35", Version: 1, Name: "Security exceptions", Unit: UnitCount, CatalogRef: _securityCatalog + "s35",
		Formula:    "distinct active security exceptions affecting the scope and expired approvals in a separate estimate",
		Estimators: _exceptionStates, Roles: _collectedRoles, Inputs: []string{InputDefinition, "decision"},
	},
	{
		ID: "S38", Version: 1, Name: "Findings from new analysis inputs", Unit: UnitCount, CatalogRef: _securityCatalog + "s38",
		Formula: "distinct applicable security identities first detected on unchanged code due to a change of database, rules or analysis scope",
		Roles:   _findingRoles, Inputs: _comparisonInputs,
	},
	{
		ID: "I08", Version: 1, Name: "Missing expected checks", Unit: UnitRatio, CatalogRef: _ciCatalog + "i08",
		Formula: "distinct expected logical checks without a terminal outcome / expected checks",
		Roles:   []string{"numerator", "denominator"}, Inputs: []string{InputDefinition, "expected_checks"},
	},
	{
		ID: "I09", Version: 1, Name: "Missing or incomplete expected reports", Unit: UnitRatio, CatalogRef: _ciCatalog + "i09",
		Formula: "expected report scopes without a complete valid report on the requested head / expected report scopes",
		Roles:   []string{"numerator", "denominator"}, Inputs: []string{InputDefinition, "expected_reports", "finding_report"},
	},
}
