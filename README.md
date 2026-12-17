# Notes API — воспроизводимое окружение в Docker

[![CI](https://github.com/iiikrakeniii/Docer/actions/workflows/ci.yml/badge.svg)](https://github.com/iiikrakeniii/Docer/actions/workflows/ci.yml)

Небольшой сервис заметок с HTTP API: **Node.js 22 + Express + PostgreSQL 17**.
Приложение написано специально для этой работы (минимальный CRUD: создать и прочитать заметку).

## Быстрый старт

Нужны только Git, Docker и Docker Compose.

```bash
git clone https://github.com/iiikrakeniii/Docer.git notes-api
cd notes-api
docker compose up -d --build --wait
```

Проверка:

```bash
curl -X POST localhost:8080/notes -H "Content-Type: application/json" -d '{"title":"Hello","body":"first note"}'
curl localhost:8080/notes
curl localhost:8080/notes/1
```

Остановка: `docker compose down` (данные сохраняются), полная очистка вместе с томом: `docker compose down -v`.

### Переменные окружения

`.env.example` содержит учебные значения. Чтобы их поменять:

```bash
cp .env.example .env    # и отредактировать .env
```

Если `.env` нет, `compose.yaml` подставляет те же значения по умолчанию (`${VAR:-default}`), поэтому проект запускается и без него.

| Переменная | Назначение | По умолчанию |
|---|---|---|
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | учётка и имя базы; те же значения передаются приложению как `DB_USER` / `DB_PASSWORD` / `DB_NAME` | `notes` / `notes_password` / `notes` |
| `APP_PORT` | порт на компьютере, куда публикуется приложение | `8080` |

### Веб-страница

После запуска откройте http://localhost:8080/: там список заметок и форма для добавления. Страница работает через тот же API (`GET /notes`, `POST /notes`).

### Режим разработки: `docker compose watch`

```bash
docker compose watch
```

Compose следит за файлами (секция `develop.watch` в `compose.yaml`):
- изменения в `src/` копируются в работающий контейнер, процесс перезапускается (`sync+restart`), образ не пересобирается;
- изменение `package.json` вызывает полную пересборку образа (`rebuild`).

Проверка: правка ответа `/health` в `src/server.js` подхватилась без ручной пересборки:

```
Watch enabled
Syncing service "app" after 2 changes were detected
 Container praktika-7-app-1 Restarting
 Container praktika-7-app-1 Started
```
```
{"status":"ok"}                    ← до правки
{"status":"ok","watch":"works"}    ← через несколько секунд после сохранения файла
```

### CI (GitHub Actions)

`.github/workflows/ci.yml` при каждом push на чистой машине GitHub:
1. клонирует репозиторий и выполняет `docker compose up -d --build --wait`;
2. создаёт запись через `POST /notes` и читает её через `GET /notes`;
3. проверяет, что открывается веб-страница;
4. делает `down` и `up` и проверяет, что запись сохранилась в томе;
5. выводит логи и удаляет окружение (`down -v`).

Это автоматическая версия эксперимента «Запуск из чистой копии». Статус показывает значок в начале README и вкладка **Actions**.

### Логи

Приложение пишет каждый запрос в stdout (`POST /notes -> 201 (17 ms)`), запросы `/health` не логируются.

```bash
docker compose logs app            # логи только приложения
docker compose logs --tail 20 app  # последние 20 строк
docker compose logs -f app         # следить в реальном времени (Ctrl+C — выход)
docker compose logs -t --since 5m db  # логи БД за 5 минут с метками времени
```

## API

| Метод | Путь | Описание |
|---|---|---|
| `GET` | `/health` | жив ли процесс (без обращения к БД) |
| `GET` | `/notes` | список заметок |
| `GET` | `/notes/:id` | одна заметка |
| `POST` | `/notes` | создать заметку: `{"title": "...", "body": "..."}` |

## Что изменено для контейнеризации

- Параметры подключения к БД читаются из переменных окружения (`src/db.js`), хост БД — `db`, имя сервиса в Compose.
- Приложение при старте само создаёт схему (`ensureSchema()` в `src/server.js`, `CREATE TABLE IF NOT EXISTS`) и только потом начинает принимать HTTP-запросы. Операция идемпотентна: на пустом томе таблица создаётся, на существующем ничего не меняется. Если БД недоступна при старте, процесс завершается с кодом 1, и Docker перезапускает его (`restart: unless-stopped`).
- Ошибки БД во время работы отдаются как HTTP 503 с текстом ошибки и не роняют процесс. Обработчик `pool.on('error')` не даёт упасть приложению при обрыве соединений.
- Добавлен `/health` для healthcheck контейнера, а каждый запрос пишется в лог.

## Устройство

### Dockerfile (две стадии)

1. **`deps`** — из `node:22-alpine` копируются **только** `package.json` и `package-lock.json`, затем `npm ci --omit=dev`. Получается каталог `node_modules` с production-зависимостями.
2. **`runtime`** — чистый `node:22-alpine`. В него через `COPY --from=deps` переносится **только** `/app/node_modules` (без кэша npm). Затем копируются `package.json` и `src/`. Процесс запускается от пользователя `node`, а не root.

Почему правка исходника не переустанавливает зависимости: слой `RUN npm ci` зависит только от файлов, скопированных перед ним (манифестов). `src/` копируется последним, поэтому изменение кода инвалидирует только слой `COPY src`.

Итоговый образ: `notes-api:latest`, около 246 МБ. Внутри только `node_modules`, `package.json`, `src`. Нет `.git`, dev-зависимостей, кэша npm, Dockerfile и README.

### .dockerignore

Исключает `.git`, `.github`, `node_modules` (генерируется локально), `.env` и прочие локальные настройки (`.vscode`, `.idea`), а также файлы, которые не нужны в образе.

### compose.yaml

| Сервис | Образ | Роль |
|---|---|---|
| `db` | `postgres:17-alpine` | СУБД. Данные в именованном томе `db-data`. Порт **не** публикуется, доступна только внутри сети проекта. Healthcheck: `pg_isready` |
| `app` | собирается из Dockerfile | API и веб-страница. Стартует после `db: service_healthy`, при старте создаёт таблицу. Публикует порт `8080 → 3000`. Свой healthcheck по `/health` |

Порядок при первом запуске с пустым томом: Postgres инициализирует кластер → healthcheck `db` становится зелёным → стартует `app`, создаёт таблицу `notes` и открывает порт → healthcheck `app` зелёный → `--wait` завершается.

## Эксперименты

Ниже фактический вывод (Docker 29.10.1, Compose v5.8.1, Windows 11 + Docker Desktop).
Во время экспериментов порт 8080 был занят другой копией проекта, поэтому они запускались с `APP_PORT=8081`
(`export APP_PORT=8081` в bash или `$env:APP_PORT=8081` в PowerShell). Это заодно показывает, что порт настраивается переменной окружения. По умолчанию используется 8080.

### 1. Запуск из чистой копии

```bash
git clone https://github.com/iiikrakeniii/Docer.git ../Praktika-7-clean
cd ../Praktika-7-clean
docker compose -p notes-clean up -d --build --wait
docker compose -p notes-clean ps -a
curl -s -X POST localhost:8081/notes -H 'Content-Type: application/json' -d '{"title":"First note","body":"hello from clean clone"}'
curl -s localhost:8081/notes
docker compose -p notes-clean logs app
```

```
 Volume notes-clean_db-data Creating
 Volume notes-clean_db-data Created
 Container notes-clean-db-1 Healthy
 Container notes-clean-app-1 Healthy

app Up 6 seconds (healthy) 0.0.0.0:8081->3000/tcp
db Up 11 seconds (healthy) 5432/tcp

{"id":1,"title":"First note","body":"hello from clean clone","created_at":"2026-12-17T11:49:41.067Z"}
[{"id":1,"title":"First note","body":"hello from clean clone","created_at":"2026-12-17T11:49:41.067Z"}]

app-1  | schema: table "notes" is ready
app-1  | notes-api listening on port 3000
app-1  | POST /notes -> 201 (4 ms)
app-1  | GET /notes -> 200 (2 ms)
```

**Вывод.** Имя проекта `-p notes-clean` создаёт новый пустой том `notes-clean_db-data`. Одна команда поднимает БД и приложение. Приложение создаёт таблицу (`schema: table "notes" is ready`) и только после этого начинает слушать порт. Запись создаётся и читается. У `db` порт 5432 не опубликован наружу (нет `0.0.0.0:`), у `app` опубликован.

### 2. Кэш сборки

```bash
docker build -t notes-api:cachetest .                   # первая сборка
echo '// cache test change' >> src/server.js            # меняем только исходник
docker build --progress=plain -t notes-api:cachetest .
```

```
#9 [deps 3/4] COPY package.json package-lock.json ./
#9 CACHED
#10 [deps 4/4] RUN npm ci --omit=dev && npm cache clean --force
#10 CACHED
#11 [runtime 3/5] COPY --from=deps /app/node_modules ./node_modules
#11 CACHED
#12 [runtime 4/5] COPY package.json ./
#12 CACHED
#13 [runtime 5/5] COPY src ./src
#13 DONE 0.0s
```

**Вывод.** Шаг `npm ci` отмечен `CACHED`: его входные данные (манифесты) не изменились. Заново выполнился только `COPY src ./src`, единственный слой, зависящий от изменённого файла.

### 3. Пересоздание окружения

```bash
docker compose up -d --build --wait
curl -s -X POST localhost:8081/notes -H 'Content-Type: application/json' -d '{"title":"Persistent note","body":"must survive down"}'
docker compose down
docker volume ls --filter name=praktika-7
docker compose up -d --wait
curl -s localhost:8081/notes
```

```
{"id":4,"title":"Persistent note","body":"must survive down","created_at":"2026-12-17T11:50:12.024Z"}

 Container praktika-7-app-1 Removed
 Container praktika-7-db-1 Removed
 Network praktika-7_default Removed

DRIVER    VOLUME NAME
local     praktika-7_db-data

[..., {"id":4,"title":"Persistent note","body":"must survive down","created_at":"2026-12-17T11:50:12.024Z"}]
```

**Вывод.** `docker compose down` удалил контейнеры и сеть, но не тома. Данные сохранил именованный том **`praktika-7_db-data`** (`db-data` с префиксом имени проекта), смонтированный в `/var/lib/postgresql/data`. При повторном старте `CREATE TABLE IF NOT EXISTS` ничего не трогает: таблица уже есть. Записи с `id` 1–3 остались от предыдущих запусков в том же томе. Данные удаляются только через `docker compose down -v`.

### 4. Недоступность СУБД

```bash
docker compose stop db
curl -s -w ' HTTP %{http_code}\n' localhost:8081/notes
docker compose ps -a
docker compose logs --tail 3 app
docker compose start db
curl -s -o /dev/null -w 'HTTP %{http_code}\n' localhost:8081/notes
docker compose ps
```

```
 Container praktika-7-db-1 Stopped

{"error":"database unavailable","detail":"getaddrinfo EAI_AGAIN db"} HTTP 503

app Up 18 seconds (healthy)
db Exited (0) 5 seconds ago

app-1  | pg pool error: terminating connection due to administrator command
app-1  | GET /notes failed: getaddrinfo EAI_AGAIN db
app-1  | GET /notes -> 503 (5005 ms)

 Container praktika-7-db-1 Started
 Container praktika-7-db-1 Healthy

HTTP 200
app Up 25 seconds (healthy)
db Up 6 seconds (healthy)
```

**Вывод.**
- **Симптом:** запрос к данным возвращает `HTTP 503` с `getaddrinfo EAI_AGAIN db`. Контейнер `db` остановлен, поэтому имя `db` не резолвится во внутреннем DNS Compose. `/health` при этом отвечает: процесс жив, недоступна только БД.
- **Диагностика:** `docker compose ps -a` показывает `db Exited`. В `docker compose logs app` видно, что Postgres закрыл соединения (`terminating connection due to administrator command`) и следующий запрос упал.
- **Восстановление:** `docker compose start db`. **Перезапуск приложения не нужен:** пул `pg` открывает новые соединения при следующем запросе. Аптайм `app` продолжал расти (18 s → 25 s), значит контейнер не перезапускался.

**Дополнительно: приложение стартует, когда БД выключена.** Если перезапустить `app` при остановленной `db`, создать схему не получится, и процесс завершится:

```
app-1  | schema init failed: getaddrinfo EAI_AGAIN db
```

Docker перезапускает контейнер по `restart: unless-stopped`. После `docker compose start db` очередная попытка проходит, `app` становится `healthy`, а запросы возвращают `HTTP 200`.

## Структура

```
.
├── Dockerfile
├── .dockerignore
├── compose.yaml
├── .env.example
├── package.json / package-lock.json
├── src/
│   ├── db.js          # пул подключений из env
│   ├── server.js      # HTTP API + создание схемы при старте
│   └── public/
│       └── index.html # веб-страница
└── .github/workflows/ci.yml  # автоматическая проверка на GitHub
```
