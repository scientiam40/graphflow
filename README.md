# GraphFlow: OrientDB и ПП №719

Командный репозиторий для обработки документов, построения графовых моделей в OrientDB, визуализации и предварительной структурированной проверки продукции по ПП РФ №719.

## Что входит

- `src/electromotiv_pipeline/` — Python-pipeline и Graph API.
- `frontend/` — React 19, React Flow и Three.js.
- `orientdb/` — основная схема OrientDB.
- `infra/` — Docker Compose и локальная инфраструктура.
- `database/` — схема OrientDB, миграции, безопасные примеры импорта и экспорта.
- `profiles/` — профили технологического лидерства и ПП №719.
- `data/pp719/` — рабочая таблица по тестовому продукту.
- `tests/` и `.github/workflows/` — тесты и CI.
- `docs/` — архитектура и инструкции.

## Быстрый старт

1. Скопируйте `.env.example` в `.env` локально и заполните значения. `.env` не коммитится.
2. Выполните `bash scripts/bootstrap_local.sh`.
3. Запустите решение: `bash scripts/run_local_solution.sh`.
4. Откройте frontend на `http://127.0.0.1:5173`, Graph API на `http://127.0.0.1:8090`, OrientDB Studio на `http://127.0.0.1:2480`.
5. Перед импортом ПП №719 проверьте код продукции, редакцию постановления и нормативные источники в таблице `data/pp719/pp719_liion_battery_graphflow.xlsx`.

## Тестовый сервер

Для малонагруженного стенда на Beget VPS подготовлен отдельный Docker Compose с закрытой
OrientDB, Graph API, production-сборкой frontend и автоматическим HTTPS через Caddy.
Инструкция: [`docs/instructions/DEPLOY_BEGET.md`](docs/instructions/DEPLOY_BEGET.md).

## Важно

Репозиторий не должен содержать локальную базу OrientDB, пароли, токены, `.env`, `node_modules`, виртуальные окружения или приватные ключи. Таблица ПП №719 является рабочей моделью и не заменяет проверку актуальной редакции постановления, кода продукции и требований в официальных источниках.

Техническая основа синхронизирована с `mxsfog/GraphFlow` с разрешения владельца. Подробности: `NOTICE.md`, `SECURITY.md` и `docs/instructions/START_HERE.md`.
