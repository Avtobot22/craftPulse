package handler

import (
	"strings"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

type ruleGuidance struct {
	description string
	remediation string
}

// The bundled tools may report only a rule ID. Keep the guidance separate from untrusted result messages.
func findingRuleGuidance(f *entity.FindingOccurrence, report *entity.TechnicalReport) ruleGuidance {
	if report.Mode != entity.CheckModeBuiltin {
		return ruleGuidance{}
	}
	switch [3]string{report.ProfileID, strings.ToLower(report.Producer), f.RuleID} {
	case [3]string{"go-default", "golangci-lint", "unused"}:
		return ruleGuidance{
			"Анализатор нашёл объявление Go, на которое нет ссылок.",
			"Проверьте, должно ли объявление использоваться. Подключите его по назначению или удалите, затем запустите проверки Go на новом коммите.",
		}
	case [3]string{"js-default", "eslint", "no-unused-vars"}, [3]string{"js-default", "eslint", "@typescript-eslint/no-unused-vars"}:
		return ruleGuidance{
			"ESLint нашёл неиспользуемое объявление или импорт.",
			"Удалите объявление или импорт, если он больше не нужен. Если значение должно участвовать в работе программы, добавьте его использование и проверьте тесты.",
		}
	case [3]string{"python-default", "ruff", "F401"}:
		return ruleGuidance{
			"Ruff нашёл импорт, который не используется в файле.",
			"Удалите лишний импорт. Если он входит в публичный интерфейс модуля, отметьте его как экспорт и повторите проверку Python.",
		}
	case [3]string{"git-markdown-openapi", "craftpulse-docs", "missing-file"}:
		return ruleGuidance{
			"Целевого файла ссылки нет в этой версии репозитория.",
			"Укажите путь к существующему файлу, добавьте целевой файл или уберите устаревшую ссылку. Повторите проверку документации.",
		}
	case [3]string{"git-markdown-openapi", "craftpulse-docs", "missing-anchor"}:
		return ruleGuidance{
			"Целевой файл найден, но внутри него нет указанного якоря.",
			"Сверьте якорь с заголовком целевого раздела и обновите ссылку. Повторите проверку документации.",
		}
	case [3]string{"git-markdown-openapi", "spectral", "oas3-schema"}:
		return ruleGuidance{
			"В указанном месте документ не соответствует схеме OpenAPI 3.",
			"Сверьте поле в указанной строке со схемой используемой версии OpenAPI. Исправьте тип, формат или структуру и запустите проверку снова.",
		}
	}
	return ruleGuidance{}
}
