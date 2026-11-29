package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"

	"github.com/zricethezav/gitleaks/v8/config"

	"github.com/Avtobot22/craftPulse/backend/internal/usecase/normalize"
)

type releaseMetadata struct {
	ParserVersions          map[string]string `json:"parser_versions"`
	GitleaksDefaultRulesSHA string            `json:"gitleaks_default_rules_sha"`
}

func main() {
	rulesHash := sha256.Sum256([]byte(config.DefaultConfig))
	metadata := releaseMetadata{
		ParserVersions:          normalize.ParserVersions(),
		GitleaksDefaultRulesSHA: hex.EncodeToString(rulesHash[:]),
	}
	if err := json.NewEncoder(os.Stdout).Encode(metadata); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
