package calc

const (
	inputProductionObservations    = "production_observations"
	inputProductionServiceBindings = "production_service_bindings"
)

var productionInputs = []string{InputDefinition, inputProductionObservations, inputProductionServiceBindings}

func productionEvidence(objects ...string) map[string]any {
	return map[string]any{"input_types": productionInputs, "contribution_objects": objects}
}

var productionDefinitions = []Definition{
	{
		ID: "I37", Version: 1, Name: "Observed production deployment frequency", Unit: "deployments/day", CatalogRef: _ciCatalog + "i37",
		Formula: "distinct successful production rollout identities divided by UTC days in the window, grouped by service and production environment; successful run or tag does not qualify", Roles: []string{"numerator", "denominator", "missing"}, Inputs: productionInputs,
		Parameters: productionEvidence("deployment", "utc_window"),
	},
	{
		ID: "I38", Version: 1, Name: "Observed commit-to-production time", Unit: UnitSeconds, CatalogRef: _ciCatalog + "i38",
		Estimators: []string{EstimatorP50, EstimatorP85}, Formula: "first observed successful production rollout including a change minus that change's commit time; unique repository and SHA per service/environment; nearest-rank p50 and p85", Roles: []string{"numerator", "missing"}, Inputs: productionInputs,
		Parameters: productionEvidence("deployment", "deployment.changes"),
	},
	{
		ID: "I39", Version: 1, Name: "Change failure rate", Unit: UnitRatio, CatalogRef: _ciCatalog + "i39",
		Formula: "production rollouts explicitly linked to a confirmed production incident requiring intervention / terminal production rollouts with classified incident linkage; proximity candidates never count", Roles: []string{"numerator", "denominator", "missing"}, Inputs: productionInputs,
		Parameters: productionEvidence("deployment", "incident.confirmed_deployment"),
	},
	{
		ID: "I40", Version: 1, Name: "Recovery time after a failed production change", Unit: UnitSeconds, CatalogRef: _ciCatalog + "i40",
		Estimators: []string{EstimatorP50, EstimatorP85}, Formula: "incident recovery time minus onset, only for incidents requiring intervention and explicitly attributed to an observed rollout of an affected service and environment; recovery cohort", Roles: []string{"numerator", "excluded"}, Inputs: productionInputs,
		Parameters: productionEvidence("incident", "incident.confirmed_deployment"),
	},
	{
		ID: "I41", Version: 1, Name: "Deployment rework rate", Unit: UnitRatio, CatalogRef: _ciCatalog + "i41",
		Formula: "production rollouts classified as unplanned rework with an explicit incident reference / terminal production rollouts with known rework classification", Roles: []string{"numerator", "denominator", "missing"}, Inputs: productionInputs,
		Parameters: productionEvidence("deployment", "deployment.rework_incident"),
	},
	{
		ID: "I42", Version: 1, Name: "Production rollback rate", Unit: UnitRatio, CatalogRef: _ciCatalog + "i42",
		Formula: "rollouts with confirmed rollback / terminal production rollouts with known rollback outcome", Roles: []string{"numerator", "denominator", "missing"}, Inputs: productionInputs,
		Parameters: productionEvidence("deployment", "deployment.rolled_back"),
	},
	{
		ID: "I43", Version: 1, Name: "Verified delivery evidence", Unit: UnitRatio, CatalogRef: _ciCatalog + "i43",
		Formula: "successful releases with immutable digest, source SHA and checks evidence reporting the same digest and SHA before production / observed successful releases by service/environment", Roles: []string{"numerator", "denominator"}, Inputs: productionInputs,
		Parameters: productionEvidence("deployment", "deployment.checks_evidence_url"),
	},
	{
		ID: "I46", Version: 1, Name: "Production observation completeness", Unit: UnitRatio, CatalogRef: _ciCatalog + "i46",
		Estimators: []string{"outcome", "changes", "incidents"}, Formula: "independent shares of known production deployments with known rollout outcome, classified complete change mapping, and classified incident mapping", Roles: []string{"numerator", "denominator"}, Inputs: productionInputs,
		Parameters: productionEvidence("deployment", "incident.confirmed_deployment"),
	},
}
