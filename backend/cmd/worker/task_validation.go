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

func publishTaskValidation(cfg config.Config, args []string, out io.Writer) error {
	org, team, window, asOf, err := validationArgs(args)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	revision, err := app.PublishTaskValidation(ctx, cfg, org, team, window, asOf)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintln(out, revision)
	return err
}

func validationArgs(args []string) (org, team entity.ID, w entity.Window, asOf time.Time, err error) {
	flags := flag.NewFlagSet("publish-task-validation", flag.ContinueOnError)
	flags.TextVar(&org, "organization", org, "organization UUID")
	flags.TextVar(&team, "team", team, "team UUID")
	flags.TextVar(&w.From, "from", time.Time{}, "manifest period start")
	flags.TextVar(&w.To, "to", time.Time{}, "manifest period end")
	flags.TextVar(&asOf, "as-of", time.Time{}, "manifest as_of")
	step := flags.String("step", "", "week or month")
	if err := flags.Parse(args); err != nil {
		return org, team, w, asOf, err
	}
	if flags.NArg() != 0 {
		return org, team, w, asOf, errors.New("unexpected positional arguments")
	}
	w.Step = entity.Step(*step)
	return org, team, w, asOf, nil
}
