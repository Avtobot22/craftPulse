package fixture

import "io"

func ReadIgnored(r io.Reader) error {
	if _, err := io.ReadAll(r); err != nil {
		return nil
	}
	return nil
}

func ReadChecked(r io.Reader) error {
	if _, err := io.ReadAll(r); err != nil {
		return err
	}
	return nil
}
