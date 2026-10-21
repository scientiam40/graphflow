# Тестовое развертывание GraphFlow на Beget VPS

Эта конфигурация рассчитана на один малонагруженный стенд для разработки и тестовых
пользователей. Наружу публикуются только HTTP/HTTPS. Graph API и OrientDB доступны только
внутри Docker-сетей.

## 1. Создайте сервер

В Beget Cloud создайте VPS с готовым Docker на Ubuntu 24.04. Для первого стенда рекомендуется:

- 2 vCPU;
- 4 ГБ RAM;
- 30–40 ГБ SSD;
- публичный IPv4.

Добавьте DNS A-запись выбранного домена или поддомена на публичный IPv4 сервера. Для выпуска
HTTPS-сертификата порты 80 и 443 должны быть доступны из интернета.

## 2. Получите проект

Подключитесь к VPS по SSH и выполните:

```bash
git clone https://github.com/scientiam40/graphflow-orientdb-pp719.git
cd graphflow-orientdb-pp719
cp deploy/env.example .env
```

Откройте `.env` и обязательно задайте:

- `SITE_ADDRESS` — домен без `http://` и пути, например `graphflow.example.ru`;
- `ORIENTDB_ROOT_PASSWORD` — отдельный случайный пароль базы;
- `GRAPH_API_USERNAME` и `GRAPH_API_PASSWORD` — данные тестового пользователя.

Сгенерировать пароль на сервере можно командой `openssl rand -base64 32`.

## 3. Запустите

```bash
docker compose --env-file .env -f compose.beget.yml up -d --build
docker compose --env-file .env -f compose.beget.yml ps
```

Caddy автоматически запросит и будет обновлять HTTPS-сертификат. После успешного запуска
откройте `https://<SITE_ADDRESS>` и войдите с `GRAPH_API_USERNAME` и `GRAPH_API_PASSWORD`.

## 4. Обновляйте

```bash
git pull --ff-only
docker compose --env-file .env -f compose.beget.yml up -d --build
```

## 5. Импортируйте DOCX

Пока загрузка через браузер не реализована, скопируйте документ в контейнер API и запустите
штатный импорт:

```bash
docker compose --env-file .env -f compose.beget.yml cp ./document.docx api:/tmp/document.docx
docker compose --env-file .env -f compose.beget.yml exec api \
  python -m electromotiv_pipeline import-documents \
  --file /tmp/document.docx \
  --title "Тестовый документ" \
  --graph-id "test-document"
```

После импорта обновите страницу GraphFlow и выберите созданный граф в поле «Карта». Отчёты
импорта сохраняются в постоянном Docker volume `graphflow_api_outputs`.

## 6. Диагностика

```bash
docker compose --env-file .env -f compose.beget.yml ps
docker compose --env-file .env -f compose.beget.yml logs --tail=200 api frontend caddy
curl -fsS https://<SITE_ADDRESS>/health
```

## Данные и резервное копирование

Графовые данные хранятся в Docker volume `graphflow_orientdb_databases`. Не удаляйте volumes
командой `docker compose down -v`. Автоматический backup VPS не заменяет проверяемый экспорт
OrientDB; перед использованием стенда для ценных данных настройте отдельный регулярный экспорт.

## Ограничения тестового стенда

- Один общий пользователь Graph API; индивидуальных учетных записей и ролей пока нет.
- Загрузка DOCX через браузер пока не реализована; документы импортируются командой внутри
  контейнера API.
- OrientDB Studio намеренно не публикуется в интернет.
- Для публичного или производственного использования нужны аудит доступа, отдельные пользователи,
  лимиты загрузок и регулярные проверяемые резервные копии.
