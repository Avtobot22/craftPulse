# Запуск демонабора

Установи Go по версии из [go.mod](go.mod) и выполни команды в `demo-dataset/`.

```sh
dataset_dir=$(mktemp -d)
go run ./cmd/dataset generate --seed 21 --out "$dataset_dir/model.json" \
  --tasks "$dataset_dir/tasks.json" --settings "$dataset_dir/settings.json" \
  --repos "$dataset_dir/repos.json" --repo-dir "$dataset_dir/repos"
```

## Сверка ожиданий

```sh
go run ./cmd/dataset compare expected.json actual.json
```
