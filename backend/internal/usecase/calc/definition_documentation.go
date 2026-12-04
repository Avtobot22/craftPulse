package calc

import "strings"

const (
	_docsCatalog     = "docs/product/metrics/documentation.md#"
	_inputDocsRoot   = "documentation_root"
	_inputDocsReport = "documentation_report"
	_estDocRoots     = "roots"
	_estDocRead      = "documents"
	_estDocCoverage  = "coverage"
	_estRootOwner    = "root_owner"
	_estDocOwners    = "document_owners"
	_estSpectral     = "spectral_findings"
)

var (
	_docsInputs               = []string{InputDefinition, _inputDocsRoot, _inputDocsReport}
	_documentationDefinitions = []Definition{
		{
			ID: "D01", Version: 1, Name: "Documentation coverage", Unit: UnitCount, CatalogRef: _docsCatalog + "d01",
			Estimators: []string{_estDocRoots, _estDocRead, _estDocCoverage}, Inputs: _docsInputs, Roles: _completeRoles,
			Formula:    "confirmed roots and read documents; read / eligible documents when the inventory is complete",
			Parameters: map[string]any{"estimators": []string{_estDocRoots, _estDocRead, _estDocCoverage}, "ratio_estimator": _estDocCoverage},
		},
		{
			ID: "D03", Version: 1, Name: "Documentation owners", Unit: UnitRatio, CatalogRef: _docsCatalog + "d03",
			Estimators: []string{_estRootOwner, _estDocOwners}, Inputs: _docsInputs, Roles: _completeRoles,
			Formula:    "explicit root owner and Markdown documents with an owner / eligible Markdown documents under the configured front matter rule",
			Parameters: map[string]any{"estimators": []string{_estRootOwner, _estDocOwners}, "document_format": "markdown"},
		},
		{
			ID: "D10", Version: 1, Name: "Broken local links", Unit: UnitRatio, CatalogRef: _docsCatalog + "d10",
			Inputs: _docsInputs, Roles: _completeRoles, Formula: "confirmed missing files and anchors / checked local links",
		},
		{
			ID: "D24", Version: 1, Name: "OpenAPI validity", Unit: UnitRatio, CatalogRef: _docsCatalog + "d24",
			Estimators: []string{"", _estSpectral}, Inputs: _docsInputs, Roles: _completeRoles,
			Formula:    "valid / checked specifications, with Spectral findings counted separately",
			Parameters: map[string]any{"count_estimator": _estSpectral},
		},
		docQualityDefinition("D02", "Document parsing coverage", UnitRatio, "parsed / eligible documents in the confirmed root, with format and language in the evidence"),
		docQualityDefinition("D04", "Declared documentation purpose and audience", UnitRatio, "eligible Markdown documents with an explicit type and audience / checked Markdown documents"),
		docQualityDefinition("D08", "Overdue document review", UnitRatio, "documents past their declared review date / documents with a declared review date", "count", "share"),
		docQualityDefinition("D09", "Age of document content", UnitSeconds, "as of minus latest first-parent Git change to document bytes; nearest-rank p50 and p85", EstimatorP50, EstimatorP85),
		docQualityDefinition("D12", "Documents outside the configured navigation graph", UnitCount, "documents unreachable from the declared navigation entries through verified local document links"),
		docQualityDefinition("D13", "Markdown structure findings", UnitRatio, "unique configured structure violations and distinct affected documents / checked Markdown documents", "rules", "affected_documents", "share"),
		docQualityDefinition("D14", "OpenAPI description coverage", UnitRatio, "structurally nonempty, non-placeholder descriptions / operations and effective parameters in separate cohorts", "operations", "parameters"),
		docQualityDefinition("D17", "API documentation review obligations", UnitRatio, "changed mapped operations with outstanding instruction review / changed operations with explicit instruction obligations"),
		docQualityDefinition("D18", "Reviewed document content", UnitRatio, "eligible documents with a declared review on the current content SHA-256 / eligible documents"),
		{
			ID: "D30", Version: 1, Name: "Open documentation findings", Unit: UnitCount, CatalogRef: _docsCatalog + "d30",
			Inputs: _docsInputs, Roles: _completeRoles, Formula: "open findings of enabled checks; age since the earliest report of the same fingerprint in the repository",
			Parameters: map[string]any{"age_unit": "seconds"},
		},
	}
)

func docQualityDefinition(id, name, unit, formula string, estimators ...string) Definition {
	d := Definition{
		ID: id, Version: 1, Name: name, Unit: unit, Formula: formula, CatalogRef: _docsCatalog + strings.ToLower(id),
		Inputs: _docsInputs, Roles: _completeRoles, Estimators: estimators,
	}
	if len(estimators) != 0 {
		d.Parameters = map[string]any{"estimators": estimators}
	}
	return d
}
