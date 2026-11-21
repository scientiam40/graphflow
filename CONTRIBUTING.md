# Разработка Graphflow

## Рабочий порядок

`main` — проверенная общая версия. Создавайте от неё отдельную ветку `codex/<задача>`
или `feature/<задача>`, затем запрос на слияние. До слияния должны пройти проверки
именно последнего коммита. Не выполняйте force push в общую ветку и не переносите
в проект чужую базу, `.env` или загруженные документы.

Автоматическое удаление ветки после слияния включено. Перед ручной уборкой старой
ветки подтвердите вхождение её изменений в main; для squash сверяйте дерево или патчи,
а не только SHA. Не удаляйте активные checkout и незавершённую работу.

На 21.11.2026 защита main недоступна на текущем тарифе приватного репозитория:
GitHub возвращает 403. Поэтому обязательность PR и проверок пока является правилом
команды, а не серверным ограничением. Приватность ради включения защиты не меняется.
Перед слиянием проверьте успех **CI / build**, **Integrated module 719 / module** и
**Integrated module 719 / stack** именно для последнего head PR.
После изменения head дождитесь нового прогона. Ограничение отслеживается в Issue #7.
[Состояние репозитория и порядок уборки](docs/REPOSITORY_MAINTENANCE.md).

Сначала используйте [запуск демо](README.md). Для разработки frontend с Vite смотрите
[frontend/README.md](frontend/README.md). Полный стенд: [интеграция](docs/INTEGRATION.md).

## Локальные проверки

Из корня репозитория, PowerShell:

```powershell
.venv/Scripts/python.exe scripts/check_docs.py
.venv/Scripts/python.exe -m pip install -r modules/pp719/app/requirements.txt pytest==9.0.2 ruff==0.15.5
.venv/Scripts/python.exe -m ruff check src tests modules/pp719/app scripts/run_graphflow.py scripts/backup_graphflow.py scripts/check_demo.py
.venv/Scripts/python.exe -m pytest -q
npm ci --prefix frontend
npm run test --prefix frontend
npm run build --prefix frontend
```

Проверка консалтингового цикла и исполнения стратегии в настоящем Chromium:

```powershell
npm exec --prefix frontend -- playwright install --only-shell chromium
npm run test:e2e --prefix frontend
```

Перед ней выполните сборку frontend. Playwright сам поднимает сервер на 127.0.0.1:8112
с новой учебной базой в `.runtime/ui-tests/`. Рабочие базы и секреты демо не используются;
занятый порт вызывает ошибку, подключение к произвольному работающему серверу запрещено.
Проверяются сохранение, согласование, история, уход с черновиком, два управленческих
обзора, проверка эффекта, ввод нулевого факта и узкий экран.
Следы ошибок и снимки находятся в `.runtime/ui-test-results/`.
Это покрытие указанных сценариев, а не автоматическая приёмка всех экранов.
Настройка запуска сервера: [Playwright webServer](https://playwright.dev/docs/test-webserver).

Для Django-тестов в отдельном терминале задайте локальную тестовую конфигурацию:

```powershell
$env:GRAPHFLOW_SECRET_KEY = "local-tests-only-not-for-deployment"
$env:GRAPHFLOW_DEV = "1"
$env:GRAPHFLOW_SQLITE = "1"
$env:GRAPHFLOW_UNIFIED = "0"
$env:PYTHONPATH = "src"
.venv/Scripts/python.exe modules/pp719/app/manage.py check
.venv/Scripts/python.exe modules/pp719/app/manage.py makemigrations --check --dry-run
.venv/Scripts/python.exe modules/pp719/app/manage.py test workspace --noinput
```

Общий режим выключен только в конфигурации тестов самостоятельного backend.
Тесты подписанного шлюза сами включают его через override_settings. Обычный запуск
единого демо должен оставаться в общем режиме; не переносите тестовые секреты в размещение.
В Linux/macOS используйте `.venv/bin/python` и переменные окружения своей оболочки.

Тесты PostgreSQL, OrientDB, контейнеров и сквозной интеграции запускаются в GitHub Actions.
Локальный pytest без внешней базы пропускает отдельную проверку OrientDB — это нормально,
но не заменяет полный CI перед слиянием.

## Документация и пути

- Точка входа — README. Технические инструкции — docs/INTEGRATION.md.
- ССП — docs/ssp, модуль 719 — docs/pp719.
- При переименовании обновляйте импорты, Docker COPY, скрипты, тесты и ссылки.
- Имя Python-пакета electromotiv_pipeline и пути Django сохраняются для совместимости.
- Миграции Django не удаляются и не перенумеровываются ради уборки.
- Локальные данные и копии в .runtime не входят в Git и не являются мусором.

В запросе на слияние укажите задачу, итоговое поведение, реальные проверки и ограничения.
Не заявляйте проверку полного стенда по результату одной локальной сборки.
