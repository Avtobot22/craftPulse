package envelope

//go:generate go tool oapi-codegen -config oapi-codegen.yaml ../../../api/envelope.yaml
//go:generate go run ./schemagen -in ../../../api/envelope.yaml -out schemas.gen.json
