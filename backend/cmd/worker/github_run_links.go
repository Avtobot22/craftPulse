package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"time"

	"github.com/Avtobot22/craftPulse/backend/config"
	"github.com/Avtobot22/craftPulse/backend/internal/app"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func recoverGitHubRunLinks(cfg config.Config, args []string, out io.Writer) error {
	var org, scope entity.ID
	flags := flag.NewFlagSet("recover-github-run-links", flag.ContinueOnError)
	flags.TextVar(&org, "organization", org, "organization UUID")
	flags.TextVar(&scope, "scope", scope, "GitHub connection repository scope UUID")
	limit := flags.Int("limit", 100, "maximum number of runs (1-1000)")
	apply := flags.Bool("apply", false, "queue the selected runs (default is preview only)")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 0 {
		return errors.New("unexpected positional arguments")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	n, err := app.RecoverGitHubRunLinks(ctx, cfg, org, scope, *limit, *apply)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintf(out, "selected=%d apply=%t\n", n, *apply)
	return err
}
