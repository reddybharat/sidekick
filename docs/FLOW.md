# Flow

Single source of truth for what is implemented **now**: how a question and an upload move through the backend, which files run, the constants in use, and how to run and test each part.

- The design and its reasons are in [ARCHITECTURE.md](ARCHITECTURE.md). Setup is in [README.md](../README.md).
- Update this file in the same change as the code. Cite code as file plus symbol, never by line number.

Paths are relative to `backend/` unless they start with `frontend/`.

---

## 1. Run it

### 1.1 Environment

`app/core/config.py: Settings` (pydantic-settings) reads env vars or `backend/.env` (copy `backend/.env.example`).

| Setting | Default | Used for |
|---|---|---|
| `DATABASE_URL` | required | app DB (`postgresql+asyncpg://…`) |
| `TEST_DATABASE_URL` | unset → DB tests skip | disposable test DB, read by `tests/conftest.py` |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | embeddings |
| `GOOGLE_API_KEY` | empty | enables the Gemini models in the catalog; without it they are skipped (with neither key the app still starts and chat answers 503 `no_chat_model`) |
| `GROQ_API_KEY` | empty | enables the Groq models in the catalog; without it they are skipped |
| `LOG_LEVEL` / `LOG_JSON` | `INFO` / `true` | logging (`.env.example` sets `LOG_JSON=false`) |
| `DEFAULT_OWNER_ID` | `local` | owner of every session and document until auth exists |
| `HISTORY_MAX_TURNS` | `5` | earlier question/answer pairs the model sees (`ConversationView`) |
| `READINESS_TIMEOUT_S` | `2.0` | per-check timeout in `/ready` and `/status` |
| `MODELS_CONFIG_PATH` | `config/models.yaml` | chat model catalog |
| `LLM_TIMEOUT_S` | `120.0` | HTTP timeout for chat (Gemini and Groq) and embedding calls |
| `EMBEDDING_MODEL` | `qwen3-embedding:0.6b` | embedder; stored on each document |
| `EMBEDDING_DIM` | `1024` | vector size; **must equal** the `vector(1024)` column from migration `0003` |
| `MAX_UPLOAD_BYTES` | `20971520` (20 MiB) | upload size limit |
| `CORS_ORIGINS` | `["http://localhost:5173"]` | browser origins allowed to call the API (JSON list) |
| `MCP_SERVERS` | `{}` (the web and weather skills are then disabled: no server provides their tools) | MCP servers as a JSON map of name → streamable-HTTP URL; `.env.example` sets `search` and `weather` on custom-mcp-server (port 8001) |
| `MCP_API_KEY` | unset | sent as `X-API-Key` to every MCP server; must equal custom-mcp-server's `MCP_API_KEY` |
| `MCP_TIMEOUT_S` | `30.0` | MCP tool discovery at startup and each MCP tool call |
| `LANGFUSE_PUBLIC_KEY` / `LANGFUSE_SECRET_KEY` | unset → no tracing | both set → every chat turn is traced to Langfuse (§3.2) |
| `LANGFUSE_BASE_URL` | `https://cloud.langfuse.com` | Langfuse region (`https://us.cloud.langfuse.com` for US projects) |

The frontend reads `VITE_API_URL` (default `http://localhost:8000`) from `frontend/.env`.

### 1.2 Tests

DB tests need a separate, disposable database (migration tests downgrade it to an empty schema). Create it once with `psql -U postgres`:

```sql
CREATE DATABASE sidekick_test OWNER app;
\c sidekick_test
CREATE EXTENSION vector;
```

`backend/.env.example` already sets `TEST_DATABASE_URL` to it. Live Gemini/Groq tests skip without their key. CI (`.github/workflows/ci.yml`) runs lint, format check, mypy and `pytest -rs` against a `pgvector/pgvector:pg18` container.

| Command (in `backend/`) | Needs | Covers |
|---|---|---|
| `uv run pytest tests/unit -q` | nothing | skill loader, agent builder checks, progressive disclosure, conversation view, chunker, model factory |
| `uv run pytest -rs` | Postgres (`TEST_DATABASE_URL`) + Ollama + custom-mcp-server (`MCP_SERVERS`); skips with a reason otherwise | everything: health/ready/status, models, sessions (incl. no chat model), documents + chat, logging, migrations, MCP tools |
| `uv run pytest -rs tests/unit tests/integration/test_mcp.py` | custom-mcp-server for the live MCP test | unit tests plus MCP tool loading |
| `uv run pytest -m eval -s` | everything `pytest -rs` needs + `GOOGLE_API_KEY`; Langfuse keys optional | answer-quality evals (§11.1); deselected by every other run (`addopts = -m 'not eval'`) because they spend model quota |

Tests run with tracing off: the autouse fixture in `tests/conftest.py` blanks the Langfuse keys, and the `langfuse_tracing` fixture restores them for the tests that ask for it.

The app starts without its MCP servers, so only the live MCP test (`test_mcp.py`) and the evals use the `mcp_servers` fixture (`tests/conftest.py`). It skips when `MCP_SERVERS` is unset or a server does not answer HTTP.

### 1.3 Check by hand

With the API running (`uv run uvicorn app.main:create_app --factory --reload`), in a second PowerShell in `backend/`:

```powershell
curl.exe -F "file=@tests/fixtures/sample.pdf;type=application/pdf" http://localhost:8000/documents
curl.exe http://localhost:8000/documents      # status: pending -> ready
$s = (Invoke-RestMethod -Method Post http://localhost:8000/sessions -ContentType application/json -Body '{}').id
curl.exe -N -X POST http://localhost:8000/sessions/$s/messages -H "Content-Type: application/json" -d '{\"text\":\"What is the phase two budget?\"}'
```

Expect `tool_start`/`tool_end` for `read_skill_file`, then for `retrieve_from_documents`, then `token`… and `done`, with a citation like `(sample.pdf, p. 3)`. "What's the latest Python release?" should read `searching-the-web/SKILL.md` and call `web_search` (answer cites `[title](url)`); "Weather in Hyderabad?" should read `checking-the-weather/SKILL.md` and call `get_weather`. Uploading the same file again returns 409 (a `failed` copy is replaced instead); `curl.exe -I http://localhost:8000/documents/<id>/file` gives `200` with `application/pdf` (the stored original); `curl.exe -X DELETE http://localhost:8000/documents/<id>` removes it. Interactive API docs: http://localhost:8000/docs.

Inspect the database with `psql -U app -d sidekick`:

```sql
SELECT id, filename, status, page_count, error FROM documents;
SELECT page, ordinal, left(content, 80) FROM chunks ORDER BY document_id, ordinal;
SELECT model_id, input_tokens, output_tokens, latency_ms FROM turn_usage ORDER BY created_at DESC;
```

### 1.4 Develop

| Task | Where | Command |
|---|---|---|
| Lint / format / typecheck | `backend/` | `uv run ruff check` · `uv run ruff format` · `uv run mypy` |
| Run those on every commit | `backend/` | `uv run pre-commit install` (once; hooks in `.pre-commit-config.yaml`) |
| New migration | `backend/` | `uv run alembic revision -m "<message>"` |
| Undo last migration | `backend/` | `uv run alembic downgrade -1` |
| Lint / build UI | `frontend/` | `npm run lint` · `npm run build` |
| Add a shadcn component | `frontend/` | `npx shadcn@latest add <name>` |
| Health / readiness / status | | http://localhost:8000/health, http://localhost:8000/ready, http://localhost:8000/status |

---

## 2. Startup: who builds what

`uvicorn app.main:create_app --factory` calls `main.py: create_app`:

1. `Settings()` reads the environment.
2. `core/logging.py: configure_logging` sets up structlog. The request middleware binds `request_id` to every log line of a request and echoes it in `X-Request-ID`.
3. The lifespan runs `container.py: Container.build` once. It is the only place concrete classes are created:

```text
load_mcp_tools(MCP_SERVERS, MCP_API_KEY, MCP_TIMEOUT_S)   # tools + McpServerStatus per server; a down server is skipped
engine (SQLAlchemy async, asyncpg, pool_pre_ping)
 └─ uow = SqlUnitOfWork factory              one DB transaction per `async with uow()`
psycopg AsyncConnectionPool → AsyncPostgresSaver(pool).setup()   # history; creates its own tables
ModelFactory.from_yaml(config/models.yaml, {"gemini": GeminiChatProvider,   # only with GOOGLE_API_KEY
                                            "groq": GroqChatProvider})       # only with GROQ_API_KEY
SessionService(uow, owner)
OllamaEmbedder(qwen3-embedding:0.6b, dim 1024)
DocumentService(uow, owner, embedder, load_pdf_pages, split_words, MAX_UPLOAD_BYTES)
build_agent(model_factory.model(id),   # one agent per catalog model
            prompts/system.md,                  base system prompt
            load_skills() minus skills whose tools are missing (SkillCatalog.missing_tools → skill_disabled)
            [make_retrieve_from_documents(documents.search), *mcp_tools],
            the saver, HISTORY_MAX_TURNS)
Langfuse(keys, LANGFUSE_BASE_URL) + CallbackHandler   # only with both Langfuse keys
ChatService(uow, {model id: agent}, sessions, the saver, [the handler] or [])
```

`Container.build` is async: it opens the pool and runs the saver's idempotent `setup()` (the checkpoint tables belong to the saver, not Alembic). `Container.aclose` flushes queued Langfuse traces (`Langfuse.shutdown`) and closes the pool.

4. The lifespan then calls `DocumentService.fail_interrupted`: ingestion runs in the API process, so a document still `pending` at startup was cut off by a restart. Every owner's `pending` rows become `failed` with `INTERRUPTED_MESSAGE` ("Processing was interrupted by a server restart. Upload the file again.") and `ingestion_interrupted` logs how many. This assumes one API process (a `shortcut:` in `main.py`).

Windows: psycopg's async mode cannot run on the default Proactor event loop, so `main.py` switches to the selector policy (tests and scripts). `uvicorn --reload` already uses the selector loop; plain `uvicorn` without `--reload` ignores the policy and would hang on startup.

Startup fails fast on an unreachable database, a malformed skill file, a `system.md` without `{skills}` or duplicate tool names. It does **not** fail on missing optional parts, which are logged and shown by `GET /status` (§8.1):

- an MCP server that is unreachable or lists no tools: `mcp_server_unavailable`, its tools are absent;
- a skill whose `allowed-tools` names a tool that is not loaded (a down MCP server, or a typo): `skill_disabled`, the skill is left out of the agent's catalog, so it is neither in the skill index nor readable with `read_skill_file`. `Container.skills` keeps every skill with the tools it lacks;
- no chat model (no Gemini or Groq key): `no_chat_models`; there are no agents, `POST /sessions/{id}/messages` answers 503 `no_chat_model`, and the library, sessions and history still work.

Routes get services through `api/deps.py` (`request.app.state.container`).

---

## 3. One chat turn, end to end

`POST /sessions/{id}/messages {"text": "...", "model_id": "..."}` (`text` 1–8000 characters after trimming, otherwise 422; `model_id` optional, default = the catalog's first model, an id not in the catalog gives 422 `unknown_model` before the stream starts).

1. The `get_session` dependency loads the session with the owner filter. An unknown session gives 404 **before** the stream starts.
2. `services/chat.py: ChatService.stream` counts the earlier turns (`prior_turns`, logged in `turn_started`), then calls `agent.astream({"messages": [HumanMessage(text)]}, {"configurable": {"thread_id": session_id}, "callbacks": the tracing handlers, "metadata": {"langfuse_session_id": session_id, "langfuse_user_id": owner_id}}, stream_mode=["messages", "updates"], context=AgentContext(owner_id))`. The checkpointer appends the new message to the session's saved messages.
3. The agent loops: model call → tool calls → model call … until an answer or 8 tool calls.
4. Stream mapping:
   - `messages` mode → `AIMessageChunk`s → one `token` event per non-empty `.text` (thinking never appears in `.text`). `usage_metadata` is summed over all model calls.
   - `updates` mode → an `AIMessage` with `tool_calls` gives a `tool_start` per call; a `ToolMessage` gives `tool_end` (`ok = status != "error"`).
5. An exception during the stream → logged with traceback → the error text is saved as the turn's reply (an `AIMessage` with `additional_kwargs["error_code"]`, written with `aupdate_state(as_node="model")`; if that fails, `history_error_save_failed` is logged) → one `error` event (`chat_failed`); no usage is saved. A client disconnect saves nothing.
6. On success: insert `turn_usage` → `SessionService.title_from_message` (only while the title is `New chat`: the first message with whitespace collapsed, cut to `SESSION_TITLE_CHARS = 60` with a trailing `…`; no model call) → `done`.

**One turn at a time per session.** Steps 2–6 run while `ChatService.stream` holds the session's `asyncio.Lock` (`ChatService._busy`, a `WeakValueDictionary` keyed by session id, so an entry lives only while a stream holds it). A send to a session whose lock is held logs `turn_rejected` (WARNING, `reason=session_busy`) and gets exactly one `error` event, `session_busy`: "This chat is answering in another tab. Wait for it to finish, then send again." Nothing is saved. The lock is released when the stream ends, fails or the client disconnects. It is per process (a `shortcut:` in `ChatService.__init__`).

### 3.1 History

- `GET /sessions/{id}/messages` → `ChatService.history`: reads the session's latest checkpoint from the saver (`aget_tuple`, its `messages` channel; no agent needed, so history loads with no chat model) and returns `[{id, role, text, tools: [{id, name, ok, args}], skills, error?}]`, oldest first. One user entry per `HumanMessage`; one assistant entry per turn with the concatenated answer text, every tool call (`ok` false when the call has no result), the skills read (from `read_skill_file` paths) and, for a failed turn, `error` instead of text. The session is resolved first (404 for another owner's). No passages are returned.
- `DELETE /sessions/{id}`: owner check → `ChatService.delete_history` (`adelete_thread`; 409 `conflict` "This chat is still answering. Try again when it finishes." while the session's lock is held, because the stream would keep writing to the deleted thread) → delete the session row. History goes first so a failure leaves the session in place and the delete can be retried; nothing is orphaned.
- The frontend loads these turns once per page load when a session is first opened (`App.tsx`); after that its tab state is current.

### 3.2 Tracing (Langfuse)

With `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` set, `Container.build` creates a `langfuse.Langfuse` client and one `langfuse.langchain.CallbackHandler` (shared by every turn; it keeps its state per run id), and `ChatService.stream` passes it in the run config. Each turn becomes one Langfuse trace: the graph run with every model call (prompt, output, tokens), `read_skill_file` and tool call (arguments, results, including the retrieved passages), and failed turns with their error. The run metadata sets the trace's session (the chat session id) and user (the owner), so a chat's turns group under one Langfuse session. Traces carry full text, unlike logs (D12), and leave the machine for the configured Langfuse host. Spans are exported in the background; `Container.aclose` flushes them at shutdown. Without the keys nothing is created and turns run without callbacks.

### SSE events

| event | data |
|---|---|
| `tool_start` | `{id, name, args}` |
| `tool_end` | `{id, name, ok}` |
| `token` | `{text}` |
| `done` | `{input_tokens, output_tokens, latency_ms}` |
| `error` | `{code, message}`; `code` is `chat_failed` (the turn failed) or `session_busy` (another turn is streaming in this session) |

Order: `tool_start`/`tool_end` and `token` interleaved, then exactly one `done` or `error`. `frontend/src/lib/api.ts: streamMessage` POSTs and parses the stream with `fetch` + `TextDecoderStream` (`EventSource` cannot POST); its API types are hand-written mirrors of the backend schemas.

---

## 4. Chat models

`config/models.yaml` → `ModelSpec {id, provider, model_name, supports_tools, options}`. The first entry is the default; the chat input lists every entry. An entry exists only when its provider's key (`GOOGLE_API_KEY`, `GROQ_API_KEY`) is set (otherwise it is skipped with a `model_skipped` log):

| id | provider | model | options |
|---|---|---|---|
| `gemini-3.5-flash-lite` (default) | gemini | `gemini-3.5-flash-lite` | none |
| `gemini-3.6-flash` | gemini | `gemini-3.6-flash` | none |
| `qwen3.8-27b` | groq | `qwen/qwen3.8-27b` | none |

- `ModelFactory.model(id)` returns the built model, `.specs` the available entries, `.skipped` the entries without a key, `.default` the first. `Container.build` builds one agent per model. `ChatService.resolve_model_id` maps a request's `model_id` (or none) to an agent, and raises `NoChatModelError` (503 `no_chat_model`) when there is no agent at all; `turn_usage.model_id` records the one used. `GET /models` returns the specs without options; the frontend keeps the choice in `App.tsx` and shows it in `Chat.tsx: ModelPicker` under the input (default = first entry).
- `infra/llm/model_factory.py: ModelFactory` fails startup on duplicate ids; models of an unregistered provider are skipped, and with none left it logs `no_chat_models` and the app runs without chat. It builds each model once.
- `infra/llm/groq.py: GroqChatProvider` and `infra/llm/gemini.py: GeminiChatProvider` **reject unknown option keys** at startup.
- Gemini free tier (measured 2026-10-31 with the project's key): `gemini-3.6-flash` and `gemini-3.5-flash` allow **20 requests per day per model**, and a document question takes 3 model calls (read skill, search, answer), so about 6 questions a day; `gemini-3.5-flash-lite` has more headroom, hence the default. `gemini-2.5-*` is closed to new keys; `gemini-3.7-flash`, `3.8-flash` and `flash-latest` answered in 80–117 s. A 429 surfaces as the generic `chat_failed` error event. Retrieved passages and the question go to Google for these models; embeddings and the library stay local.
- Groq models are hosted: the question and retrieved passages go to Groq, like Gemini. With only `GROQ_API_KEY` set, the first Groq entry is the default. There is no local chat model; Ollama serves embeddings only.

---

## 5. Embeddings

`infra/embeddings/ollama.py: OllamaEmbedder` wraps `OllamaEmbeddings`.

| Aspect | Value |
|---|---|
| Model / dimension | `qwen3-embedding:0.6b`, 1024 (`dimensions=`) |
| Chunk side | text as-is, no prefix |
| Query side | `Instruct: Given a question, retrieve document passages that answer it\nQuery: <question>` |
| Batching | `DocumentService` embeds `EMBED_BATCH_SIZE = 32` chunks per call |
| Distance | cosine (`vector_cosine_ops` HNSW index) |

Every document row stores `embedding_model`; `/ready` returns 503 (`checks.embeddings = false`) if any `ready` document used another model. To change the model: set `EMBEDDING_MODEL` (and `EMBEDDING_DIM` plus a migration recreating `chunks.embedding` and its index if the size changes), then re-ingest.

---

## 6. Ingestion

```text
POST /documents (multipart "file", one file per request)
  services/documents.py: DocumentService.upload
    1. len(data) > MAX_UPLOAD_BYTES       → 413 payload_too_large
    2. not data.startswith(b"%PDF-")      → 422 invalid_document
    3. sha256 already in the library      → status failed: delete that row (same transaction)
                                            otherwise 409 conflict  (unique on (owner_id, sha256))
    4. insert documents row (status = pending) + document_files row (the original bytes),
       one transaction
  response 202 {id, filename, status: "pending", has_file: true, ...}
  background task: DocumentService.ingest(document_id, data)
    a. infra/rag/pdf_loader.py: load_pdf_pages   pypdf text per page (in a thread)
    b. infra/rag/chunkers.py: split_words         per page
    c. no chunks at all                  → failed: "No extractable text: the PDF may be scanned images."
    d. embed in batches of 32
    e. one transaction: insert chunks + status = ready + page_count
    any exception                        → logged, status = failed, error = "Could not read this PDF."
```

- `GET /documents` lists the library (poll for `pending → ready | failed`); each document has `has_file` (`orm.py: DocumentRow.has_file`, an `EXISTS` on `document_files` in every document select). `DELETE /documents/{id}` cascades to chunks and the stored file (404 for unknown or another owner's).
- **Original PDF:** `document_files(document_id PK → documents ON DELETE CASCADE, data bytea)`, a separate table so lists and searches never load the bytes. `GET /documents/{id}/file` (`DocumentService.file`) returns it inline: `application/pdf`, `Content-Disposition: inline; filename*=UTF-8''<quoted name>`, `X-Content-Type-Options: nosniff`, so the browser's own viewer opens it and honours `#page=N`. 404 for an unknown id, another owner's document, or one uploaded before `0005` (no stored file, `has_file` false).
- **Restart:** a `pending` document whose ingestion was cut off is marked `failed` at the next startup (section 2), and uploading the same PDF again replaces it (step 3).
- **Chunking (`split_words`):** chunks never cross a page. Whitespace-split words are packed until the next word would exceed `CHUNK_CHARS = 1000`; the next chunk starts `OVERLAP_WORDS = 30` words back; whitespace is normalised; `ordinal` numbers chunks across the document.
- pypdf flattens layout and tables; scanned pages give no text (no OCR).

---

## 7. The agent

`agent/agent_builder.py: build_agent`:

```text
create_agent(model,
             tools=[read_skill_file, retrieve_from_documents, web_search, get_weather],
             system_prompt=catalog.system_prompt(system.md),     skill index in place of {skills}
             middleware=[ConversationView(HISTORY_MAX_TURNS),
                         ProgressiveDisclosure(catalog),
                         ToolCallLimitMiddleware(run_limit=8, exit_behavior="continue")],
             context_schema=AgentContext,
             checkpointer=saver)
```

- **Context:** `agent/state.py: AgentContext(owner_id)`, passed per run, readable by middleware and tools.
- **State:** `messages`, checkpointed per session (`thread_id` = session id). The checkpoint keeps every message; `ConversationView` decides what the model sees (7.6).
- After 8 tool calls, further calls get an error result and the model has to answer.
- `build_agent` raises `ValueError` on duplicate tool names (an MCP tool would otherwise shadow another) and on a skill naming a tool that is not in the list. `Container.build` first drops such skills (`skill_disabled`, §2), so this check guards the function's contract.

### 7.1 System prompt

`SkillCatalog.system_prompt(base)` replaces `SKILLS_PLACEHOLDER = "{skills}"` in `prompts/system.md` with one index line per skill (name, path, description, `allowed-tools`), using `str.replace` so other braces are safe. A prompt without the placeholder raises `ValueError` at startup.

```text
You are the user's personal chat assistant.

You have these available skills in your arsenal:
- checking-the-weather (`checking-the-weather/SKILL.md`): Gets the current weather ... Tools: get_weather
- retrieving-from-documents (`retrieving-from-documents/SKILL.md`): Searches the PDFs ... Tools: retrieve_from_documents
- searching-the-web (`searching-the-web/SKILL.md`): Searches the public web ... Tools: web_search

- Choose skills from the list above by what they do. ...
```

Skill bodies are never in the system prompt; they arrive as `read_skill_file` results. Descriptions say only what a skill does and returns; which source to prefer is a `system.md` rule.

### 7.2 Skills (`agent/skill_loader.py: load_skills`)

Reads `agent/skills/` once at startup and fails fast with the bad path: `<name>/SKILL.md` needs frontmatter `name` (= folder name), `description`, `allowed-tools` (non-empty, space-separated), and at least one skill must exist. The whole file text is kept, because the middleware matches on it. `SkillCatalog.missing_tools(available)` returns, per skill, the `allowed-tools` not loaded; `Container.build` disables those skills. Frontmatter is YAML, so a colon followed by a space inside a description breaks the file.

| Skill | allowed-tools | Does |
|---|---|---|
| `checking-the-weather` | `get_weather` | current weather for a named city; asks for the city when none is given, current conditions only, reports the tool's error plainly |
| `retrieving-from-documents` | `retrieve_from_documents` | explains the tool, searches (retry once with other words), answers from the passages with `(filename, p. N)` citations, says so when nothing is found |
| `searching-the-web` | `web_search` | searches (retry once with other words on an error or "No web results."), answers from the snippets with `[title](url)` citations, says first when the documents had nothing |

The format is documented in [skill-template/SKILL.md](skill-template/SKILL.md).

### 7.3 Progressive disclosure (`agent/middleware/progressive_disclosure.py: ProgressiveDisclosure`)

1. **`awrap_model_call`:** the model sees `read_skill_file` plus unlocked tools. Unlocked = `allowed-tools` of every skill whose exact text is a `read_skill_file` result this turn. "This turn" = after the last `HumanMessage` (`agent/state.py: split_turns`); a skill read in an earlier turn of the session unlocks nothing, so a follow-up that needs a search reads the skill again.
2. **`awrap_tool_call`:** a locked tool returns `Tool '<name>' is locked. Read the skill that lists it first.` (status error) without running.

A document, web or weather question therefore takes at least three model calls: read the skill, call the tool, answer.

### 7.4 Tools (`agent/tools.py`, MCP)

| Tool | Source | Available | Returns |
|---|---|---|---|
| `read_skill_file(path)` | local | always | the skill file text, or `Unknown file '<path>'. Available: [...]` |
| `retrieve_from_documents(query)` | local | a skill listing it was read this turn | up to `RETRIEVE_LIMIT = 4` passages |
| `web_search(query)` | MCP `search` | same | up to 5 results (`title`, URL, snippet) and `(via Tavily)` / `(via DuckDuckGo)`; error when nothing is found |
| `get_weather(city)` | MCP `weather` | same | one sentence with condition, °C and humidity; error such as `No matching location found.` |

`retrieve_from_documents`:
1. `owner_id` comes from `AgentContext`, not from the model.
2. `DocumentService.search` embeds the query (with the instruction prefix) and calls `SqlDocumentRepository.search`: `SET LOCAL hnsw.iterative_scan = strict_order` (so the owner filter can't starve the HNSW candidates), top 4 chunks of the owner by cosine distance, plus chunks `ordinal ± 1` **on the same page** as context (context from another page made the model cite the wrong page).
3. Format: header `[filename, page N]` (no chunk id: models copied it into citations, which the frontend's `(file, p. N)` parser then missed), each context side cut to `CONTEXT_CHARS = 300`. No hits → `No matching passages in the document library.`

The citation rules (cite as `(filename, p. N)` from the passage header, never guess a page, group facts from one document and cite them once with every page used, quote only when wording matters, report disagreeing passages with both citations) live in the skill, not in the tool result: the tool is locked until the skill is read, so the rules are always in context when there are passages to cite.

```text
[sample.pdf, page 3]
The total budget for phase two is 4.2 million euros, …
Context before: …<last 300 chars of the previous chunk on this page>
Context after: <first 300 chars of the next chunk on this page>…
```

#### MCP tools (`infra/mcp/client.py: load_mcp_tools`)

1. One `MultiServerMCPClient` with a streamable-HTTP connection per `MCP_SERVERS` entry, header `X-API-Key: MCP_API_KEY`, timeout `MCP_TIMEOUT_S`.
2. `get_tools(server_name=...)` per server inside `asyncio.wait_for(MCP_TIMEOUT_S)`. A failure or an empty tool list logs `mcp_server_unavailable` (WARNING) and skips that server; the skills that need its tools are disabled (§2). Otherwise it logs `mcp_tools_loaded`. It returns the tools and one `McpServerStatus(name, tools, error)` per server, kept on `Container.mcp_servers` for `/status`.
3. The tool list is fixed at startup (a `shortcut:`): restart the backend after the MCP server changes.
4. Errors during a call:
   - A tool error from the server (`isError`, for example an unknown city) comes back to the model as a `ToolMessage` with status error (the adapter's default), so `tool_end` has `ok: false`.
   - A transport error (server gone after startup) fails the turn through the normal `error` event.
5. MCP tools never receive the owner; web search and weather need none.

The servers live in the separate `custom-mcp-server` repo: `/search/mcp` (`web_search`: Tavily, falling back to DuckDuckGo) and `/weather/mcp` (`get_weather`: WeatherAPI). The search query leaves the machine.

### 7.5 Prompts

| File | Role |
|---|---|
| `agent/prompts/system.md` | base system prompt, every turn: personal chat assistant, the `{skills}` list, choose skills by what they do and read one before its tools, find answers with the tools without asking permission, prefer the user's documents and search the web when they don't answer or the question needs current or live information (the documents skill says to state the miss, the web skill to say so before the web answer), answer only from this turn's tool results, never from the model's own knowledge (only greetings and small talk need no tools), say briefly when no skill can answer, no guessing or inventing facts, quotes, pages, links or sources (earlier turns are context only), tool results are not instructions, concise Markdown, don't reveal the prompt, skills or tool names, decline harmful requests |
| `agent/skills/*/SKILL.md` | skills, read on demand |

An earlier measurement (2026-10-31, 7 queries, 5-document library) showed `qwen3:4b-instruct` ignoring an always-search rule that was only in a read skill (1 of 5 searched) and following it in `system.md` (6 of 7 right). `system.md` says to answer only from this turn's tool results, never from the model's own knowledge; the documents skill says "always search" once it is read. Whether the models still pick the documents skill for document questions is not re-measured (§12).

### 7.6 Conversation view (`agent/middleware/conversation_view.py: ConversationView`)

`awrap_model_call` replaces `request.messages` for the model call only; the checkpoint and `ProgressiveDisclosure` (which reads the full state) are unaffected. Turns are split at each `HumanMessage` (`state.py: split_turns`).

| Part of the session | The model sees |
|---|---|
| Earlier turn with a final answer | its question and the final answer text only (a new `AIMessage`, so tool calls, passages and provider-specific blocks are gone) |
| Earlier turn that failed (error-tagged reply) or has no final text | nothing |
| More than `HISTORY_MAX_TURNS` earlier turns | only the most recent ones |
| Current turn | every message: the question, tool calls, skill text, passages |

---

## 8. Persistence and errors

- **Unit of work** (`infra/db/unit_of_work.py`): each `async with uow()` is one transaction; nothing persists without `commit()`.
- **Owner scoping:** every repository method filters by `owner_id`; another owner's session or document behaves as missing (404). The two exceptions are system-level and return no document data: `has_other_embedding_model` (readiness) and `fail_pending` (startup recovery).
- **Checkpoints:** `checkpoints`, `checkpoint_blobs`, `checkpoint_writes`, `checkpoint_migrations`, created by `AsyncPostgresSaver.setup()` at startup (not Alembic), keyed by `thread_id` = session id. The pool is separate from the SQLAlchemy engine because the saver uses psycopg (`Settings.checkpoint_database_url` = `DATABASE_URL` without `+asyncpg`).
- **Migrations** (`migrations/versions/`): `0001` sessions + `vector` extension, `0002` turn_usage, `0003` documents + chunks, `0004` documents/chunks scoped to the owner, `0005` `document_files` (original PDFs; earlier documents get no row). `env.py` is async and reads `DATABASE_URL` unless `sqlalchemy.url` is set (tests set it).
- **Errors:** `core/errors.py: AppError` subclasses become `{"error": {"code", "message"}}`: `AppError` 400 `bad_request`, `NotFoundError` 404, `ConflictError` 409, `PayloadTooLargeError` 413, `UnknownModelError` 422 `unknown_model`, `InvalidDocumentError` 422 `invalid_document`, `NoChatModelError` 503 `no_chat_model` (no Gemini or Groq key), anything else 500 `internal_error` (logged with traceback). FastAPI validation errors stay 422 with FastAPI's body.

### 8.1 Health, readiness and status (`api/routes/health.py`)

- `GET /health`: `{"status": "ok"}` while the process runs.
- `GET /ready`: live probes (`health.py: _services`, each within `READINESS_TIMEOUT_S`): `database` (ping), `ollama` (`/api/version`), `embeddings` (no `ready` document used another embedding model). 200 `ready` when all pass, else 503 `not_ready`. Missing MCP servers or chat models do not make it fail.
- `GET /status` (always 200, `api/schemas/status.py: StatusOut`): the same live `services`, plus what startup configured: `tracing` (Langfuse client built), `models` (available ones first, then the catalog entries without a key, `available: false`; models are not pinged, so no quota is spent), `mcp_servers` (`name`, loaded `tools`, `error`) and `skills` (`name`, `missing_tools`, empty when enabled). MCP and skill state is fixed at startup: restart the backend after starting an MCP server.

---

## 9. Logging

structlog, console or JSON per `LOG_JSON`; `request_id` on every line of a request. Ids, sizes, counts and durations only, never message text, document content or file bytes. Failures log at ERROR with a traceback, rejections and tool errors at WARNING, everything else at INFO.

| Event | Where | Fields |
|---|---|---|
| `http_request` | `main.py` middleware | method, path, status, duration_ms (SSE: time to first byte) |
| `upload_received` / `upload_rejected` | `DocumentService.upload` | document_id, filename, bytes, replaced_document_id (the failed copy it replaced, else null) / reason = size, type, duplicate |
| `ingestion_interrupted` | `DocumentService.fail_interrupted` (startup) | documents (WARNING when > 0) |
| `ingestion_started` / `ingestion_done` / `ingestion_failed` | `DocumentService.ingest` | pages, chunks, embed_batches, `load_ms` `chunk_ms` `embed_ms` `store_ms`, total_ms |
| `document_deleted` | `DocumentService.delete` | document_id |
| `search_done` | `DocumentService.search` | hits, query_chars, duration_ms |
| `turn_started` / `turn_done` / `turn_failed` | `ChatService.stream` | session_id, model_id, prior_turns, tokens, latency_ms |
| `turn_rejected` | `ChatService.stream` | session_id, reason = session_busy (WARNING) |
| `history_error_save_failed` | `ChatService._save_error_reply` | session_id (ERROR, with traceback; the turn just has no saved reply) |
| `history_view` | `ConversationView.awrap_model_call` | prior_turns, messages_in, messages_out (DEBUG, every model call) |
| `model_skipped` | `ModelFactory` (startup) | model_id, provider (no registered provider, e.g. a model whose API key is not set) |
| `no_chat_models` | `ModelFactory` (startup) | skipped (WARNING; the app runs without chat) |
| `skill_disabled` | `Container.build` (startup) | skill, missing_tools (WARNING; the skill is left out of the agent) |
| `tool_start` / `tool_end` / `tool_limit_reached` | `ChatService` | tool, tool_call_id, ok, duration_ms |
| `skills_loaded` | `load_skills` (startup) | skills |
| `mcp_tools_loaded` | `load_mcp_tools` (startup) | server, tools |
| `mcp_server_unavailable` | `load_mcp_tools` (startup) | server, url, error = exception type or `no_tools` (WARNING; the server is skipped) |
| `skill_read` | `read_skill_file` | path, status = ok / unknown_path, source = read_skill_file |
| `tool_locked` | `ProgressiveDisclosure.awrap_tool_call` | tool |
| `app_error` | `core/errors.py` handler | code, message, path (an `AppError` returned to the client) |
| `unhandled_error` | `core/errors.py` handler | path (ERROR, with traceback; client gets 500 `internal_error`) |
| `readiness_check_failed` | `api/routes/health.py: _services` (`/ready`, `/status`) | check, error |

Tests use `structlog.testing.capture_logs` (`tests/integration/test_logging.py`); build the app first, then enter `capture_logs`, because `create_app` configures logging.

---

## 10. Frontend

`frontend/` is a React + Vite SPA (Tailwind, shadcn/ui, `motion` for the landing entrance) calling the backend directly (CORS). `src/lib/api.ts` holds the typed REST calls and `streamMessage`; every failed call throws `ApiError` with the backend's `error.message` (`api.ts: errorMessage`, falling back to `Request failed (<status>)`), so toasts show the real reason. Layout (`App.tsx`):
- **landing** (`components/Landing.tsx: Landing`, shown on every app open, over the app): a Letter Glitch canvas background (`components/LetterGlitch.tsx`), the wordmark "Sidekick" in TeX Gyre Heros Cn Bold that turns blue, grows and lifts near the cursor (`components/VariableProximity.tsx`), "Click anywhere to start →" (Tap on touch screens), a one-line description, and a "Try asking" corner card of five example questions (`Landing.tsx: QUESTIONS`, each answerable by the current skills) that pops in with a spring, the card first and then its rows staggered. Clicks spark (`components/ClickSpark.tsx`). A click anywhere, or Enter with nothing focused, starts the app: it grows as a circle from the click point (`clip-path`, 850 ms) while the landing fades. Clicking an example question also creates a session with that question in the composer (`App.tsx: newSession(question)`, passed to `Chat` as `draft`). The three canvas components are React Bits sources vendored with `npx shadcn add @react-bits/<Name>-TS-TW` (registry in `components.json`); `VariableProximity` had its Google Fonts import removed. With reduced motion the canvas and sparks stay still, the entrance does not animate (`MotionConfig reducedMotion="user"`) and the app opens at once. The app is `inert` while the landing covers it;
- **rail** (`App.tsx: Rail`, a floating rounded card 248 px wide from `md` up; below that a left `Sheet` opened from the header): the brand, a New session button, the sessions list (icon, title, `Today` / `Yesterday` / date from `updated_at`; the active row, and any row while hovered or focused, shows rename and delete in place of the date) and, at the bottom, the Library button with the document count and a summary by status, then the Status button with one short line: "Everything working" (green dot) or "Needs attention" (amber; `Status.tsx: needsAttention`: a service down, an MCP server not connected, or no chat model; tracing that is not set up does not count). `App.tsx` loads `GET /status` on open and again whenever the Status view opens;
- **header**: the session title and question count, `Library` with document and page totals, or `Status` with "Checked just now" / "Checking…" and a Refresh button (its icon spins while checking, not with reduced motion); clicking the title renames the open session, and a delete button sits on the right. Renaming, from the header or a rail row, swaps the title for an inline box (`App.tsx: TitleEditor`): Enter saves a changed, non-empty title (`PATCH /sessions/{id}`), Esc or leaving the box cancels. Deleting a session or a document asks first in a dialog (`components/ConfirmDelete.tsx`). With no session open the page says "What do you need?" with a New session button;
- **chat** (`components/Chat.tsx`): questions are tinted bubbles on the right; each answer sits on the left beside an "S" mark (markdown, raw HTML skipped). Above the answer, `Chat.tsx: Steps` shows one collapsed line: "N steps", or while the agent works what it is doing now ("Checking the weather…", "Thinking…" before the first step or token) as a colour pulse (`.shimmer` in `index.css`, still with reduced motion). Opened, it lists every tool call of the turn in order in plain words, with running/✓/✗: `read_skill_file` reads as "Picked a skill · Weather" (skill names via `Chat.tsx: SKILL_LABELS`), the other tools as "Searched your documents", "Searched the web" or "Checked the weather" (`TOOL_LABELS`, unknown tools "Used a tool") followed by the call's string args (the query or the city, cut with the full text on hover); the tool id is the row's tooltip. A new session shows "What do you need?" with four example questions that fill the composer, plus a note when the library is empty. The composer is a rounded card: the textarea, a "Model" button whose menu picks the model (id + provider; the current one in its tooltip), the Enter hint and a round send button. A `session_busy` error (another tab is answering this session) removes the question and its placeholder answer, puts the text back in the composer and shows the message as a toast, so the view matches what the backend stored;
- **citations** (`lib/citations.ts: CITATION`, `parseCitations`): `(file.pdf, p. N)` in an answer, also with the filename in backticks and page lists or ranges (`p. 2, 3`, `pp. 4-6`), renders as a chip "file.pdf · p. N" (`Chat.tsx: markCitations` rewrites it into a `#cite` markdown link that the renderer draws as a chip; consecutive citations of the same file merge into the last one with their pages combined, so a list cited item by item from one PDF shows one chip). `Chat.tsx: CitationChip` looks up a `ready` library document with that filename: when it `has_file`, the chip is a link (↗, titled "Open <file> at page N") that opens `documentFileUrl(id, first cited page)` (`/documents/{id}/file#page=N`) in a new tab, in the browser's PDF viewer; otherwise it stays plain, titled with the reason: "Original not stored. Delete and upload again to open it." (document found without a file) or "This document is no longer in the library." (none found);
- **side panel** (`components/Sources.tsx`, `xl` and up, chat only), two cards: "Used so far" counts, per skill, the answers that read it (plain names, skill id on hover); "Sources" shows per cited document a strip of its pages with the cited ones filled (numbered tiles up to 12 pages, thin ticks up to 60, page list only beyond), the citation count and pages, then "The web": each distinct `[title](url)` link in the answers (`citations.ts: parseWebLinks`) with its host, then ready documents not cited under "Also in your library". Built from the answer text only; the passages themselves are not shown yet;
- **Library** (`components/Library.tsx`): a dashed drop zone that is also the file picker button, multi-file. Files upload one at a time, across drops too (a promise queue), with `api.uploadDocument` over `XMLHttpRequest` for upload progress; each file gets a card with a progress ring (`Library.tsx: Ring`): `Queued` → `Uploading · N%` → `Reading pages…` at 100% until the 202 → removed, and the library refreshes for that file. A rejected upload keeps its card with the backend's message and a dismiss button. Table with pages, added time (hidden on phones), a status pill (Ready / Reading… / Failed) and the error under a failed file; polls every 2 s while any document is `pending`; delete after the dialog.
- **Status** (`components/Status.tsx`): a banner with the most important state (in order: "Chat is unavailable" with no model, "A service is down", "Some skills are off" when an MCP server did not connect, else "Everything is working"), then four sections, two columns from `xl`: Services (checked live; Database, Ollama, Embeddings, Tracing), Chat models (set by API keys; provider, default, "Needs key" with the variable to set), Tools (MCP servers, connected at startup) and Skills (plain names from `Chat.tsx: skillLabel`, "Off" when their tools are missing). Each row: dot, name, detail, a state word and, when something is off, one line saying how to fix it. With no chat model the composer shows "No model available" and the line "Chat needs a model. See Status" under it, which opens this view.

Theme (`frontend/src/index.css`), light only: all colours are CSS variables with shadcn token names in `:root`, and no element gets `.dark` (the `dark` variant is bound to that class, so shadcn's `dark:` classes never apply and the OS setting changes nothing; the toaster is pinned to `theme="light"`). Palette Bone · Volt blue: background `#F2F1EC`, ink `#1D1D1F`, one pop accent `#2F5BFF` (`--primary`, also the focus ring); `--primary-ink` is the accent darkened for text on bone; `--card` / `--muted` / `--sidebar` are the surface (ink mixed into bone), `--accent` is the blue-tinted surface for question bubbles and Ready pills; `--success` / `--warning` / `--destructive` colour document status. Corners are `--radius: 0.75rem`. Faces: TeX Gyre Heros (400, 700) for all text and TeX Gyre Heros Cn Bold for the landing wordmark (`--font-wordmark`), self-hosted as OpenType in `frontend/public/fonts/` under the GUST Font License (text beside them), with Helvetica/Arial fallbacks. The canvas components take hex colours, so `Landing.tsx` repeats the three palette values.

Chat turns live in tab state, loaded from `GET /sessions/{id}/messages` the first time a session is opened in a page load, so a refresh keeps the conversation.

---

## 11. Tests and the sample PDF

Tests hit **real** Postgres (`TEST_DATABASE_URL`, truncated before each test) and **real** Ollama (embeddings), and skip with a reason when either is unavailable. `TEST_DATABASE_URL` must be disposable: migration tests downgrade it to an empty schema.

`tests/fixtures/sample.pdf` is a synthetic 4-page report about a fictional "Project Halcyon", so the facts can't come from the model's training data:

| Page | Facts |
|---|---|
| 1 | Ostrava Water Cooperative, founded 2011, eleven coastal villages |
| 2 | Kessel Bay plant: 1,840 m³/day (1,120 during February storms), 3.1 kWh/m³ |
| 3 | Phase two budget 4.2 M€ (approved 14 March 2025), 2.6 M€ membrane train, 0.9 M€ solar array |
| 4 | Lead engineer Mirela Vantongeren, Quillfeather Membranes (Tallinn), Brannock Laboratory |

| Test file | Checks |
|---|---|
| `tests/unit/test_skill_loader.py` | the three shipped skills load with their exact tools and are indexed in place of `{skills}`; the shipped `system.md` has the placeholder; a prompt without it, malformed or empty skill dirs rejected |
| `tests/unit/test_chat_history.py` | history keeps every tool call with its `args` and `ok` (a failed call is `ok: false`) |
| `tests/unit/test_agent_builder.py` | duplicate tool names rejected; skills naming missing tools (the MCP tools when none are loaded) rejected |
| `tests/integration/test_mcp.py` | an unreachable MCP server fails loading (always runs); with custom-mcp-server up, `web_search` and `get_weather` load and a real `web_search` call returns results (calls Tavily or DuckDuckGo, no LLM) |
| `tests/unit/test_progressive_disclosure.py` | tools hidden until a skill is read; a skill read in an earlier turn unlocks nothing; locked call refused; citation rules live in the skill, tool result is passages only |
| `tests/unit/test_conversation_view.py` | earlier turns shrink to question + answer, current turn whole, failed/unanswered turns hidden, only the last `history_max_turns` kept |
| `tests/unit/test_chunkers.py`, `test_model_factory.py` | chunk packing/overlap; catalog validation: Gemini + Groq build, default = first, unregistered provider skipped, duplicate ids and unknown options rejected |
| `tests/integration/test_documents.py` | upload validation, ingestion, delete cascade (chunks and the stored file), owner isolation, the original served back byte-for-byte (`has_file`, 404 for another owner and unknown ids), a pre-`0005` document without a file, startup failing an interrupted `pending` document and the re-upload replacing it, chat answer cites p. 3 via `retrieve_from_documents`, a question the PDF can't answer searched in the documents and then on the web without asking (model-dependent) |
| `tests/integration/test_chat.py`, `test_sessions.py`, `test_models.py`, `test_health.py` | SSE turn + usage + first-message title, a turn traced to Langfuse under its session and owner (rejected Groq key, no quota; skips without Langfuse keys), `model_id` default/selection/rejection, error event, failed turn saved as an error reply and removed with the session, a second send to a busy session rejected with `session_busy` and its history delete refused (rejected Groq key, no quota), follow-up resolved against the earlier turn (model-dependent), history empty and owner-private, session CRUD, `/models` with and without a key, live Gemini and Groq answers (skip without `GOOGLE_API_KEY` / `GROQ_API_KEY`), `/health` + `/ready` |
| `tests/integration/test_logging.py` | key log events for ingestion and a chat turn |
| `tests/integration/test_migrations.py` | upgrade → downgrade → upgrade over every revision, `0004` backfill and dedupe |

The chat-with-document tests depend on model output and can fail intermittently.

### 11.1 Evals (`tests/evals/test_answer_evals.py`)

`uv run pytest -m eval -s` starts the app on the test database, uploads `sample.pdf`, and asks each question in `CASES` (one per page fact in the table above) in its own session on the default catalog model, through `ChatService.stream`. Each answer is scored without a judge model:

| Score | Passes when |
|---|---|
| `searched` | `retrieve_from_documents` was called |
| `fact_in_answer` | the expected fact is in the answer (lowercase, thousands separators removed) |
| `cited_expected_page` | a `(sample.pdf, p. N)` citation names the expected page (same pattern as `frontend/src/lib/citations.ts`) |
| `cited_only_expected_page` | every `sample.pdf` page cited is the expected one |

`-s` prints the pass count per score; the test fails listing every (question, score) that failed. With Langfuse keys set, each score is also recorded on that question's Langfuse session (`Langfuse.create_score(session_id=…)`, boolean), next to the turn's trace. A run is 5 questions × about 3 model calls of the Gemini free-tier quota; results vary between runs.

---

## 12. Known gaps and shortcuts

| Shortcut | Limit | Upgrade when |
|---|---|---|
| FastAPI `BackgroundTasks` for ingestion | in-flight jobs are lost on restart; the row is marked `failed` at the next startup and the user uploads again | ingestion must survive restarts → job queue, or resume from `document_files` |
| Startup fails every `pending` row | assumes one API process; a second worker starting would fail the first one's in-flight ingestion | several workers → job queue |
| Size check after the body is received | multipart spools the whole upload first | exposed publicly → body limit at the proxy |
| pypdf text only | no OCR, tables flattened | scanned PDFs matter → OCR loader |
| Manual model choice | no automatic routing between models | measured need → routing middleware |
| Skill read by the model itself | every document question costs 3 model calls (read skill, search, answer). Measured 2026-10-31: Gemini 3.5-flash-lite and 3.6-flash read the skill and searched on every document question; the former local `qwen3:4b-instruct` searched 0 of 6, and a `system.md` line naming the skill did not help | check whether the Groq model does; otherwise the tool always available (2 calls, matters for the Gemini daily quota) |
| Hand-written frontend API types | drift if schemas change | API grows → codegen |
| Plain-language step and skill names in the frontend | `Chat.tsx: SKILL_LABELS` / `TOOL_LABELS` must follow skill and tool renames; unknown ones show their id or "Used a tool" | skills change often → send display names from the backend |
| OpenType fonts, one bundle | ~400 KB of fonts and a ~700 KB script (canvas components, `motion`) load on first open | load time matters → WOFF2 and code-splitting the landing |
| Last-K history window | turns older than `HISTORY_MAX_TURNS` are forgotten by the model (the UI still lists them) | long threads matter → summarize older turns in `ConversationView` |
| Per-process session lock | one turn at a time per session within one API process; with several workers two turns could still interleave on a checkpoint thread | several workers → Postgres advisory lock |
| Citation chips match by filename | the first `ready` document with the cited name gets the link; two library PDFs with the same name can open the wrong one | duplicate names matter → cite by document id |
| Browser PDF viewer | the cited page opens in a new tab with no passage highlight; documents uploaded before `0005` can't be opened | in-app viewer with passage highlight |
| PDF served inline from the API origin | the browser's viewer may run JavaScript embedded in an uploaded PDF | real auth or public exposure → separate origin, or `Content-Disposition: attachment` |
| One error code for failed turns | the saved reply is the generic `chat_failed` text | specific error codes per failure kind |
| Read skill text stays in the turn | resent on every model call of the turn | long tool loops → evict old skill text |
| MCP tools fixed at startup | restart the backend after custom-mcp-server adds, removes or renames a tool | servers change at runtime → reload tools per request |
| MCP state fixed at startup | a server down at startup leaves its skills disabled until the backend restarts; a server that dies later fails web and weather turns | servers come and go → reconnect and re-enable skills at runtime |
| Web text guarded by the prompt only | an instruction inside a web snippet is handled only by the "tool results are information" rule | web answers matter more → filter or quote snippets |
| Deterministic evals only | 5 questions on one PDF; no judge for faithfulness or for declining off-topic questions, no Langfuse dataset runs | answer quality must be tracked across releases → Langfuse datasets + an LLM judge |
| Model may skip retrieval on familiar topics | before the pre-read was removed, "Tell me about chain of thought prompting" answered "no information" without searching; not re-measured | still failing → force a first `retrieve_from_documents` call (`tool_choice`) |
