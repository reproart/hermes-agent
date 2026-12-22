# Local API Hermes

HTTP-интерфейс на `127.0.0.1`, через который программа на этом компьютере (скрипт, «Быстрые команды» macOS, правило почты, Raycast) может **поговорить с агентом** и **управлять карточками направлений** (создавать, смотреть состояние, закрывать, комментировать) и **заметками** (найти, прочитать, создать, дописать).

Это API шлюза Hermes (`hermes gateway`): он работает, пока шлюз запущен, и не зависит от открытого окна приложения.

- **По умолчанию выключен.** Включается в **Settings → Local API** (там же порт, токен и статус) или переменными `API_SERVER_ENABLED=true`, `API_SERVER_KEY=…` в `~/.hermes/.env` и `hermes gateway`.
- **Только этот компьютер, только с токеном.** Сервер слушает `127.0.0.1`. Каждый запрос должен нести токен. Запросы с `Origin` страницы браузера отклоняются (если вы не разрешили его в `API_SERVER_CORS_ORIGINS`), а на loopback-привязке отклоняются и запросы с чужим `Host` (защита от DNS rebinding).
- **Агент тот же, что в приложении:** те же инструменты, память, модель профиля. Ограничьте инструменты для автоматизации сами, если нужно (`hermes tools`).

## Адрес и токен

Settings → Local API показывает оба. Программа может прочитать их из файла `~/.hermes/api.json` (права `0600`, пишется при запуске сервера, удаляется при остановке):

```json
{ "url": "http://127.0.0.1:8642", "port": 8642, "token": "…", "pid": 12345, "docs": "…" }
```

Если `pid` не запущенный процесс, файл устарел. Порт по умолчанию **8642**, меняется в настройках. У каждого профиля свой `api.json`.

```bash
URL=$(python3 -c "import json,os;print(json.load(open(os.path.expanduser('~/.hermes/api.json')))['url'])")
TOKEN=$(python3 -c "import json,os;print(json.load(open(os.path.expanduser('~/.hermes/api.json')))['token'])")
curl -s $URL/v1/tasks -H "Authorization: Bearer $TOKEN"
```

Запросы с телом: `Content-Type: application/json`.

## Ошибки

```json
{ "error": { "message": "…", "type": "invalid_request_error", "code": "not_found" } }
```

`401` нет или неверный токен · `403` чужой `Origin` или `Host` · `400` неверное тело или параметр · `404` нет карточки или доски · `409` конфликт · `501` на машине нет зависимостей дашборда (fastapi) для задач.

## Карточки (tasks)

Карточка — это задача доски направления; доска называется как профиль (`default`, `embs`, …). `owner`: `agent` — назначена профилю, её берёт исполнитель; `me` — ваша, исполнителя нет. Поведение (статусы, комментарии, приоритет) то же, что на доске в приложении.

| Запрос | Что делает |
|---|---|
| `GET /v1/boards` | список досок |
| `GET /v1/tasks?board=&status=&owner=&limit=` | карточки доски (`board` по умолчанию `default`; закрытые тоже в списке) |
| `POST /v1/tasks` | создать: `{title, body?, board?, owner? ("me"/"agent"), priority?, due_date? ("ГГГГ-ММ-ДД"), idempotency_key?}` → `201 {task}` |
| `GET /v1/tasks/{id}?board=` | карточка и комментарии |
| `PATCH /v1/tasks/{id}?board=` | изменить: `{status? ("todo","ready","done",…), owner?, priority?, title?, body?, due_date? ("" — убрать срок), summary?}` |
| `POST /v1/tasks/{id}/comments?board=` | комментарий: `{text, author?}` |

`idempotency_key` защищает от дублей: повторный запрос с тем же ключом возвращает ту же карточку (удобно для писем и вебхуков, которые могут прийти дважды).

```bash
# добавить карточку себе
curl -s $URL/v1/tasks -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"board":"embs","title":"Заказать банковскую карточку","owner":"me"}'

# поручить агенту (исполнитель подхватит, пока шлюз запущен)
curl -s $URL/v1/tasks -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"board":"embs","title":"Разобрать входящие за неделю","owner":"agent","priority":2}'

# что открыто у агента
curl -s "$URL/v1/tasks?board=embs&owner=agent&status=running" -H "Authorization: Bearer $TOKEN"

# закрыть карточку
curl -s -X PATCH "$URL/v1/tasks/t_abc123?board=embs" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"status":"done"}'
```

## Заметки

Работают с вашей **библиотекой заметок**: папки из `semantic_search.folders` (их заполняют папки, выбранные в Notes, например папка iA Writer; см. `semantic-search.ru.md`). Всё строго внутри этих папок: пути вне них (`..`, ссылки, чужие абсолютные пути), скрытые файлы и не-заметки отклоняются; существующие файлы **никогда не перезаписываются и не удаляются**; заметка не больше 2 МБ.

| Запрос | Что делает |
|---|---|
| `GET /v1/notes?q=&root=&limit=` | последние заметки; с `q` поиск: **по смыслу**, если установлена модель (`mode: "semantic"`, с `relevance` и фрагментом), иначе по имени файла (`mode: "name"`) |
| `GET /v1/notes/read?path=&root=` | текст заметки (`path` — относительно папки или абсолютный внутри библиотеки) |
| `POST /v1/notes` | создать: `{text, title?, folder?, tags?, ext? ("md"/"txt"), root?}` → `201 {note}`. Без `title` имя берётся из первой строки. Занятое имя получает суффикс «2», «3»… |
| `POST /v1/notes/append` | дописать в конец: `{path, text, root?}` |

`root` — какая из папок библиотеки (по имени папки или полному пути; по умолчанию первая). `tags: ["ai","embs"]` дописывает в конец строку `#ai #embs` (теги iA Writer живут в тексте). `folder` — подпапка (создаётся).

```bash
# закинуть заметку из скрипта или «Быстрых команд»
curl -s $URL/v1/notes -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"title":"Идея про API","text":"Сделать Shortcut для заметок.","tags":["ideas"]}'

# найти по смыслу
curl -s "$URL/v1/notes?q=что%20решили%20про%20хостинг&limit=5" -H "Authorization: Bearer $TOKEN"

# дописать в существующую
curl -s $URL/v1/notes/append -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"path":"Идея про API.md","text":"- ещё: токен брать из api.json"}'
```

## Чат с агентом

Существующие эндпоинты шлюза (сессии сохраняются в базе Hermes и видны в списке чатов приложения):

| Запрос | Что делает |
|---|---|
| `POST /api/sessions` | создать сессию: `{title?}` → `201 {session:{id,…}}`; `title` должен быть уникальным (иначе `400 invalid_title`), без него сессия создаётся без названия |
| `POST /api/sessions/{id}/chat` | один ход агента, ответ сразу: `{message}` → `{message:{content}}` |
| `POST /api/sessions/{id}/chat/stream` | то же потоком (SSE) |
| `GET /api/sessions/{id}/messages` | история |
| `POST /v1/runs`, `GET /v1/runs/{id}/events` | долгий запуск с событиями и подтверждениями |
| `POST /v1/chat/completions`, `/v1/responses` | совместимо с OpenAI |

### Пример: разбор входящего письма

Правило почты или скрипт отдаёт агенту письмо и получает решение; результат можно сразу превратить в карточку.

```bash
# сессию создайте один раз и запомните id (название должно быть уникальным: повтор того же title даёт 400 invalid_title)
SESSION=$(curl -s $URL/api/sessions -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"title":"Входящие письма"}' | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['session']['id'])")

curl -s $URL/api/sessions/$SESSION/chat -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "$(python3 - <<'PY'
import json
mail = "От: бухгалтерия@example.com\nТема: Счёт за ноябрь\n\nПросим оплатить счёт до 20 декабря."
print(json.dumps({"message": "Разбери письмо. Нужно ли действие и до какого срока? Ответь одной строкой.\n\n" + mail}))
PY
)"

# если нужно действие: карточка, с ключом, чтобы повтор письма не создал дубль
curl -s $URL/v1/tasks -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"board":"default","title":"Оплатить счёт бухгалтерии до 20.12","owner":"me","idempotency_key":"mail-<message-id>"}'
```

Для регулярной обработки заведите отдельную сессию (или по сессии на письмо) и не используйте одну сессию бесконечно: история растёт и дорожает.

## Отладка: что на самом деле ушло модели

Нужна, когда надо понять, откуда берутся токены: какой системный промпт, сколько схем инструментов, что добавилось к запросу (память, контекстные файлы). Работает по запросам **процесса шлюза** (API, Telegram, cron…); чаты, начатые в окне приложения, идут через другой процесс и сюда не попадают.

- **Выключено по умолчанию.** Включается в Settings → Local API (тумблер «Developer endpoint») или `local_api.debug_endpoint: true` в `config.yaml`, затем **перезапуск шлюза** (кнопка в карточке). Пока выключено, запросы не копируются и ничего не стоит.
- Последние 10 запросов хранятся **только в памяти**, на диск не пишутся; при перезапуске шлюза исчезают. В ответе скрыты секреты, а встроенные картинки заменены пометкой.

| Запрос | Что делает |
|---|---|
| `GET /v1/debug/last-request?n=1&view=full` | последние `n` запросов (1–10, новые первыми). `view=full` (по умолчанию): `messages` как отправлены, `tools`, `parameters` и `summary`; `view=summary`: только размеры |
| `DELETE /v1/debug/requests` | забыть всё: `{"cleared": N}` |

`summary` — это числа счёта: `messages.count` и `by_role`, `system_prompt_chars`, `tools.count`/`chars`/`names`, `total_chars`, `approx_input_tokens`.

### Полный пример

```bash
# 0. Один раз: Settings → Local API → включить, затем тумблер
#    «Developer endpoint…» и «Restart gateway».

# 1. Адрес и токен из файла обнаружения (у каждого профиля свой api.json)
CFG="$HOME/.hermes/api.json"
URL=$(python3 -c "import json;print(json.load(open('$CFG'))['url'])")
TOKEN=$(python3 -c "import json;print(json.load(open('$CFG'))['token'])")
AUTH="Authorization: Bearer $TOKEN"

# 2. Сделать запрос агенту: без него нечего смотреть
SESSION=$(curl -s $URL/api/sessions -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{}' | python3 -c "import sys,json;print(json.load(sys.stdin)['session']['id'])")
echo "session: $SESSION"   # пусто? запустите тот же curl с -i: в теле будет причина (токен, шлюз, заголовок)
curl -s $URL/api/sessions/$SESSION/chat -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"message":"Привет, что ты умеешь?"}'

# 3. Размеры последнего запроса
curl -s "$URL/v1/debug/last-request?view=summary" -H "$AUTH" | python3 -m json.tool

# 4. Весь запрос: сохранить и посмотреть по частям
curl -s "$URL/v1/debug/last-request" -H "$AUTH" > last-request.json
python3 - <<'PY'
import json
r = json.load(open("last-request.json"))["requests"][0]
print("model:", r["model"], "| session:", r["session_id"])
print("system prompt:", r["summary"]["system_prompt_chars"], "chars")
print("tools:", r["summary"]["tools"]["count"], "schemas,", r["summary"]["tools"]["chars"], "chars")
for t in sorted(r["tools"], key=lambda t: -len(json.dumps(t)))[:5]:
    print("  ", t["function"]["name"], len(json.dumps(t)), "chars")
print("--- system prompt (first 400 chars) ---")
print(next(m["content"] for m in r["messages"] if m["role"] == "system")[:400])
PY

# 5. Забыть записанное
curl -s -X DELETE $URL/v1/debug/requests -H "$AUTH"
```

Если эндпоинт выключен, ответ `404 debug_off` с подсказкой, как его включить.

## Проверка работающего API

Скрипт `scripts/local_api_smoke.py` (только стандартная библиотека) проходит по запущенному API и печатает PASS/FAIL по каждой проверке: ответ `/health`, отказ без токена и с чужим `Host`, доски, карточки, заметки, отладочный эндпоинт, создание сессии (и её удаление, чтобы не оставлять пустых чатов).

```bash
python3 scripts/local_api_smoke.py            # только чтение, ничего не меняет
python3 scripts/local_api_smoke.py --chat     # + один ход агента (несколько токенов)
python3 scripts/local_api_smoke.py --write    # + карточка «API smoke test» (создаётся и закрывается) и заметка с таким именем
python3 scripts/local_api_smoke.py --config ~/.hermes/profiles/embs/api.json   # другой профиль
```

Адрес и токен берутся из `~/.hermes/api.json` (или `$HERMES_HOME/api.json`). Код возврата 0, если все проверки прошли.

## Безопасность

- Токен даёт агенту выполнять команды на вашем компьютере. Относитесь к нему как к паролю: он лежит в `~/.hermes/.env` и `api.json` (права `0600`).
- **New token** в настройках меняет токен; программы со старым перестают работать, шлюз нужно перезапустить (кнопка рядом).
- Не меняйте `API_SERVER_HOST` на не-loopback без необходимости: это выставляет сервер в сеть (в настройках появится предупреждение).
