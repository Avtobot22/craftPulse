// Command adapter-confluencecloud serves the adapter contract for Confluence Cloud.
package main

import (
	"github.com/Avtobot22/craftPulse/backend/internal/adapter/confluencedc"
	"github.com/Avtobot22/craftPulse/backend/internal/app"
	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

func main() {
	app.AdapterMain("adapter-confluencecloud", func(client *adaptersdk.SourceClient) (adaptersdk.Source, error) {
		return confluencedc.NewCloud(client), nil
	})
}
