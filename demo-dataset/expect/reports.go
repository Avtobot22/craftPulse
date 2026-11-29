package expect

import (
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
)

type parsedReport struct {
	valid           bool
	tests           []testExecution
	lines, branches *coverageCounts
}

type caseID struct{ suite, class, name string }

type testExecution struct {
	id      caseID
	outcome string
}

type coverageCounts struct{ covered, total int64 }

type junitSuites struct {
	XMLName xml.Name `xml:"testsuites"`
	junitTotals
	Suites []junitSuite `xml:"testsuite"`
}

type junitSuite struct {
	XMLName xml.Name
	junitTotals
	Name   string       `xml:"name,attr"`
	Cases  []junitCase  `xml:"testcase"`
	Suites []junitSuite `xml:"testsuite"`
}

type junitTotals struct {
	Tests    *int `xml:"tests,attr"`
	Failures *int `xml:"failures,attr"`
	Errors   *int `xml:"errors,attr"`
	Skipped  *int `xml:"skipped,attr"`
}

type junitCase struct {
	Class   string    `xml:"classname,attr"`
	Name    string    `xml:"name,attr"`
	Failure *struct{} `xml:"failure"`
	Error   *struct{} `xml:"error"`
	Skipped *struct{} `xml:"skipped"`
}

type cobertura struct {
	XMLName         xml.Name `xml:"coverage"`
	LinesCovered    *int64   `xml:"lines-covered,attr"`
	LinesTotal      *int64   `xml:"lines-valid,attr"`
	BranchesCovered *int64   `xml:"branches-covered,attr"`
	BranchesTotal   *int64   `xml:"branches-valid,attr"`
}

func parseReport(data []byte, format string) parsedReport {
	if format == "cobertura" {
		var c cobertura
		if readXML(data, &c) != nil || !validCounts(c.LinesCovered, c.LinesTotal) {
			return parsedReport{}
		}
		result := parsedReport{valid: true, lines: &coverageCounts{*c.LinesCovered, *c.LinesTotal}}
		if c.BranchesCovered == nil && c.BranchesTotal == nil {
			return result
		}
		if !validCounts(c.BranchesCovered, c.BranchesTotal) {
			return parsedReport{}
		}
		if *c.BranchesTotal > 0 {
			result.branches = &coverageCounts{*c.BranchesCovered, *c.BranchesTotal}
		}
		return result
	}
	var suites junitSuites
	if err := readXML(data, &suites); err != nil {
		var suite junitSuite
		if readXML(data, &suite) != nil || suite.XMLName.Local != "testsuite" {
			return parsedReport{}
		}
		suites.Suites = []junitSuite{suite}
	}
	result := parsedReport{valid: true}
	seen := map[caseID]bool{}
	for _, suite := range suites.Suites {
		tests, ok := suite.executions("", seen)
		if !ok {
			return parsedReport{}
		}
		result.tests = append(result.tests, tests...)
	}
	if !suites.junitTotals.matches(result.tests) {
		return parsedReport{}
	}
	return result
}

func (s junitSuite) executions(parent string, seen map[caseID]bool) ([]testExecution, bool) {
	if s.Name == "" {
		return nil, false
	}
	name := s.Name
	if parent != "" {
		name = parent + "/" + name
	}
	var tests []testExecution
	for _, raw := range s.Cases {
		test := testExecution{id: caseID{name, raw.Class, raw.Name}, outcome: "pass"}
		if raw.Name == "" || seen[test.id] {
			return nil, false
		}
		for _, status := range []struct {
			present bool
			outcome string
		}{
			{raw.Failure != nil, "fail"}, {raw.Error != nil, "error"}, {raw.Skipped != nil, "skip"},
		} {
			if status.present {
				if test.outcome != "pass" {
					return nil, false
				}
				test.outcome = status.outcome
			}
		}
		seen[test.id] = true
		tests = append(tests, test)
	}
	for _, child := range s.Suites {
		nested, ok := child.executions(name, seen)
		if !ok {
			return nil, false
		}
		tests = append(tests, nested...)
	}
	return tests, s.junitTotals.matches(tests)
}

func (s junitTotals) matches(tests []testExecution) bool {
	counts := map[string]int{}
	for _, test := range tests {
		counts[test.outcome]++
	}
	for _, pair := range []struct {
		want *int
		got  int
	}{
		{s.Tests, len(tests)}, {s.Failures, counts["fail"]}, {s.Errors, counts["error"]}, {s.Skipped, counts["skip"]},
	} {
		if pair.want != nil && *pair.want != pair.got {
			return false
		}
	}
	return true
}

func validCounts(covered, total *int64) bool {
	return covered != nil && total != nil && *covered >= 0 && *covered <= *total
}

func readXML(data []byte, target any) error {
	d := xml.NewDecoder(bytes.NewReader(data))
	if err := d.Decode(target); err != nil {
		return err
	}
	for {
		token, err := d.Token()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		switch v := token.(type) {
		case xml.Comment, xml.ProcInst:
			continue
		case xml.CharData:
			if len(bytes.TrimSpace(v)) == 0 {
				continue
			}
		}
		return fmt.Errorf("extra content after XML root")
	}
}
