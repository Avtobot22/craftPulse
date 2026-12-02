package entity

import "time"

type DeliveryLinkState string

const (
	DeliveryConfirmed    DeliveryLinkState = "confirmed"
	DeliveryNotConfirmed DeliveryLinkState = "not_confirmed"
	DeliveryUnavailable  DeliveryLinkState = "unavailable"
)

type TaskDeliveryMR struct {
	Object  ObjectRef
	HeadSHA string
}

type TaskDeliveryPipeline struct {
	Object  ObjectRef
	Outcome CIOutcome
}

type TaskDeliveryRow struct {
	Task             ObjectRef
	Provider         Provider
	MRState, CIState DeliveryLinkState
	MR               *TaskDeliveryMR
	Pipeline         *TaskDeliveryPipeline
}

type TaskDeliveryPaths struct {
	From, AsOf                 time.Time
	SampleLimit                int
	ScanLimited, AccessLimited bool
	Rows                       []TaskDeliveryRow
}
