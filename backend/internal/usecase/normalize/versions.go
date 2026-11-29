package normalize

// ParserVersions reports the versions of the registered parsers for the release manifest.
func ParserVersions() map[string]string {
	versions := make(map[string]string, len(_parsers)+1)
	for _, parser := range _parsers {
		versions[parser.format] = parser.version
	}
	versions["docs_sarif"] = _docsSARIFParserVersion
	return versions
}
