// Command adapter-confluencedc serves the adapter contract for Confluence Data Center.
package main

import (
	"github.com/Avtobot22/craftPulse/backend/internal/adapter/confluencedc"
	"github.com/Avtobot22/craftPulse/backend/internal/app"
	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

func main() {
	app.AdapterMain("adapter-confluencedc", func(client *adaptersdk.SourceClient) (adaptersdk.Source, error) {
		return confluencedc.New(client), nil
	})
}
