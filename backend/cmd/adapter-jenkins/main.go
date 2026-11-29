// Command adapter-jenkins serves the adapter contract for Jenkins.
package main

import (
	"github.com/Avtobot22/craftPulse/backend/internal/adapter/jenkins"
	"github.com/Avtobot22/craftPulse/backend/internal/app"
	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

func main() {
	app.AdapterMain("adapter-jenkins", func(client *adaptersdk.SourceClient) (adaptersdk.Source, error) {
		return jenkins.New(client), nil
	})
}
