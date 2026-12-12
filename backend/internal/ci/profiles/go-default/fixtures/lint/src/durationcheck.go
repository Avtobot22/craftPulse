package fixture

import "time"

func DoubleUnits(delay time.Duration) time.Duration {
	return delay * time.Second
}

func Seconds(delay int) time.Duration {
	return time.Duration(delay) * time.Second
}
