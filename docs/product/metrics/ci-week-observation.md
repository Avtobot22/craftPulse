# Контрольная неделя CI CraftPulse

Интервал UTC `[2026-11-27, 2026-12-04)`. Получены все 7 страниц GitHub Actions REST для `Avtobot22/craftPulse` по дате создания запуска. Список содержит 640 записей, включая 478 успешных, 24 завершившихся ошибкой, 131 отменённую и 7 пропущенных. У всех 640 указан `run_attempt=1`. Для десяти успешных запусков Repository / pull request с различными изменениями отдельно сверены 190 объектов API заданий `/actions/runs/{id}/attempts/1/jobs`. 96 исполнений имели использованные для сверки итог и обе временные метки. Данные не изменялись.

Время работы в таблице измерено от первого старта до последнего конца исполненного задания. Время обратной связи измерено от создания запуска до последнего конца. Расход — сумма длительностей этих заданий, включая параллельные. Ссылка последнего столбца открывает самое длительное задание. GitHub не предоставил в этой выборке нативную длительность ожидания исполнителя. Проверка переключения исхода задания и измерений очереди выполнена на контролируемых данных.

| Запуск | Работал, с | Создание–завершение, с | Расход заданий, с | Самое длительное задание |
|---|---:|---:|---:|---|
| [46461012771](https://github.com/Avtobot22/craftPulse/actions/runs/46461012771) | 24 | 28 | 30 | [repository-check, 14 с](https://github.com/Avtobot22/craftPulse/actions/runs/46461012771/job/141996920198) |
| [46907217789](https://github.com/Avtobot22/craftPulse/actions/runs/46907217789) | 307 | 344 | 2182 | [release-profiles, 286 с](https://github.com/Avtobot22/craftPulse/actions/runs/46907217789/job/143553122508) |
| [46908895479](https://github.com/Avtobot22/craftPulse/actions/runs/46908895479) | 160 | 178 | 230 | [frontend-checks, 140 с](https://github.com/Avtobot22/craftPulse/actions/runs/46908895479/job/143558894551) |
| [46908914716](https://github.com/Avtobot22/craftPulse/actions/runs/46908914716) | 421 | 464 | 2144 | [release-profiles, 407 с](https://github.com/Avtobot22/craftPulse/actions/runs/46908914716/job/143559209247) |
| [46908917090](https://github.com/Avtobot22/craftPulse/actions/runs/46908917090) | 386 | 423 | 1929 | [backend-integration, shard 2, 366 с](https://github.com/Avtobot22/craftPulse/actions/runs/46908917090/job/143559181875) |
| [46908932016](https://github.com/Avtobot22/craftPulse/actions/runs/46908932016) | 370 | 408 | 2126 | [release-profiles, 344 с](https://github.com/Avtobot22/craftPulse/actions/runs/46908932016/job/143559239008) |
| [46908932663](https://github.com/Avtobot22/craftPulse/actions/runs/46908932663) | 161 | 185 | 227 | [frontend-checks, 139 с](https://github.com/Avtobot22/craftPulse/actions/runs/46908932663/job/143559131887) |
| [46909163554](https://github.com/Avtobot22/craftPulse/actions/runs/46909163554) | 159 | 181 | 233 | [frontend-checks, 142 с](https://github.com/Avtobot22/craftPulse/actions/runs/46909163554/job/143559858355) |
| [46912836552](https://github.com/Avtobot22/craftPulse/actions/runs/46912836552) | 280 | 284 | 1460 | [backend-integration, shard 2, 263 с](https://github.com/Avtobot22/craftPulse/actions/runs/46912836552/job/143572748675) |
| [46912865215](https://github.com/Avtobot22/craftPulse/actions/runs/46912865215) | 157 | 161 | 216 | [frontend-checks, 137 с](https://github.com/Avtobot22/craftPulse/actions/runs/46912865215/job/143572892576) |

## Два действия по результатам проверки

У десяти выбранных заданий дополнительно прочитаны временные метки отдельных шагов GitHub Actions. В четырёх запусках `frontend-checks` тесты заняли 70–72 с, линтер — 35–39 с. Оба шага идут последовательно после установки зависимостей. Первый эксперимент — выполнить проверки параллельно на одинаковом SHA и сравнить время до получения обоих результатов и суммарный расход runner-минут. Для двух из этих запусков исходные шаги доступны в [первом задании](https://github.com/Avtobot22/craftPulse/actions/runs/46908895479/job/143558894551) и [повторном наблюдении](https://github.com/Avtobot22/craftPulse/actions/runs/46912865215/job/143572892576).

В двух запусках с четырьмя интеграционными шардами дольше всех выполнялся шард 2. В первом его 366 с сравниваются с 221, 237 и 247 с остальных, во втором — 263 с со 136, 168 и 219 с. Второй эксперимент — обновить длительности наборов тестов для распределителя и перенести один долгий набор со второго шарда на самый короткий. Критерий проверки — время завершения последнего из четырёх шардов на том же SHA. [Первый прогон](https://github.com/Avtobot22/craftPulse/actions/runs/46908917090) и [второй прогон](https://github.com/Avtobot22/craftPulse/actions/runs/46912836552).

В трёх заданиях `release-profiles` непосредственно сборка образов заняла 266, 387 и 328 с. Прежде чем менять настройки кеша, нужны длительности отдельных образов внутри этого шага. Десять успешных прогонов позволяют выбрать эксперименты с длительностью. Диагностика причины нестабильности или эффекта от оптимизации потребует других наблюдений.
