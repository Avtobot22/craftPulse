package adaptersdk

import (
	"golang.org/x/mod/modfile"
	"golang.org/x/mod/module"
)

// ValidGoModuleManifest reports whether a go.mod declares a valid module import path.
func ValidGoModuleManifest(name string, body []byte) bool {
	manifest, err := modfile.ParseLax(name, body, nil)
	return err == nil && manifest.Module != nil && module.CheckImportPath(manifest.Module.Mod.Path) == nil
}
