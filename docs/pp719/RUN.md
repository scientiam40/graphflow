> **Исторический материал / история отдельного компонента.** Сохранён для прослеживаемости; его команды, планы и статусы не являются текущей спецификацией единого продукта. [Актуальное описание](../SYSTEM_OVERVIEW.md), [запуск](../INTEGRATION.md), [указатель архива](../archive/README.md).

# Локальный запуск кабинета 719

Требования: Python 3.12+, Node.js 22.12+, npm.
Команды запускаются из корня нового репозитория. Старый .env с OrientDB не используется.

## Подготовка
```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -r app/requirements.txt
npm.cmd ci --prefix cabinet
.venv\Scripts\python scripts/dev_719.py migrate
```

На Linux/macOS использовать .venv/bin/python и npm вместо npm.cmd.
scripts/dev_719.py включает только локальный режим и создаёт случайный локальный секрет в .runtime. Не публиковать этот файл. SQLite явно включается этим development launcher.

## Первый пользователь
Задайте GRAPHFLOW_BOOTSTRAP_PASSWORD безопасным способом в своём окружении (не в репозитории). Длина не менее 12 символов, пароль не должен быть распространённым.
```powershell
.venv\Scripts\python scripts/dev_719.py bootstrap_workspace --username owner --organization "Моя компания"
```
Опциональный --sample создаёт одно пустое учебное дело. Команда не перезаписывает пароль существующего пользователя.

## Запуск в двух терминалах
```powershell
.venv\Scripts\python scripts/dev_719.py runserver 127.0.0.1:8000 --noreload
npm.cmd run dev --prefix cabinet
```
Откройте http://127.0.0.1:5174 . Vite проксирует /api в Django.
Не выставляйте сервер разработки в интернет.

## PostgreSQL
compose.foundation.yml запускает только локальную БД:
```powershell
docker compose -f compose.foundation.yml up -d
```
Предварительно задайте POSTGRES_PASSWORD. В окружении backend задайте GRAPHFLOW_SQLITE=0, POSTGRES_HOST=127.0.0.1, POSTGRES_PORT=5433, POSTGRES_DB=graphflow719, POSTGRES_USER=graphflow и тот же POSTGRES_PASSWORD. Затем выполняйте миграции и запуск тем же способом.
Локальные SQLite-данные не переносятся автоматически. Не запускайте новый продукт против legacy OrientDB.

## Проверки
```powershell
.venv\Scripts\python scripts/dev_719.py test workspace --noinput
.venv\Scripts\python scripts/dev_719.py makemigrations --check --dry-run
npm.cmd run build --prefix cabinet
```
В CI дополнительно запускаются новые тесты с PostgreSQL.

Для моста OrientDB установить также локальный пакет: python -m pip install -e .
См. GRAPH_BRIDGE.md и TECHNICAL_AUDIT.md.
