# AI Coding Agent Instructions

## Project overview

**ops-navigator-managed** is the Dynatrace **Managed** edition of [ops-navigator](https://github.com/sacredna-dynatrace/ops-navigator)
(a Dynatrace SaaS AppEngine app). Managed has no AppEngine, Grail, DQL, AutomationEngine or Assist, so this app is a
standalone web app:

- `web/` — React 18 + Strato design system, built with Vite. Talks only to the BFF.
- `server/` — the BFF (Backend For Frontend): Fastify + TypeScript. Serves `web/`, calls the Dynatrace Managed
  Environment API v2, runs Claude (Anthropic API) with the Dynatrace Managed MCP server as its tools, and keeps state in SQLite.
- `shared/` — platform-free types and pure logic used by both.
- `legacy/` — the SaaS app's code, kept for reference only. Nothing builds or lints it. Port from it with `git mv`.

The design is in [docs/design.md](docs/design.md). Read it before changing structure, APIs or the AI loop.
Measured Managed API behaviour goes to `docs/managed-api-notes.md`.

## Build quality rules

- `npm run build` must pass without errors.
- `npm run lint` must pass without errors.
- `npm run typecheck` must pass without errors.

## Rules

### Secrets
- `ANTHROPIC_API_KEY`, `DT_API_TOKEN` and `DT_MCP_TOKEN` come from the environment only (`.env` locally, Secret Manager on the VM).
- Never put a secret in `web/`, in a response body, in a log line or in a committed file. `config/*.yaml` and `.env` are git-ignored; only `*.example.*` files are committed.

### Data
- Screens get their data from the BFF, which calls the Managed API directly (`server/src/dt/`). The MCP server is for Claude only.
- Every list read has a cap. When a cap cuts a result, the response says so (`truncated`) and the UI shows it.
- Times cross the BFF boundary as ISO-8601 UTC strings.

### AI (Claude)
- Use the official `@anthropic-ai/sdk`. Default model `claude-opus-5-5`; set `output_config.effort` explicitly.
- Append each assistant `content` to the history unchanged (thinking blocks included). Send all tool results of a turn in one user message.
- Tool results go through `server/src/ai/tools/shape.ts` (size cap, masking) before Claude sees them.
- Keep the system prompt and tool list stable so prompt caching works; put per-request values in the user message.
- Respect the limits in `server/src/ai/guard.ts`; never raise them in code to make a test pass.

### UI - Strato
- Use Strato components wherever possible. Never import from the `@dynatrace/strato-components` package root;
  import from the category subpath (e.g. `@dynatrace/strato-components/layouts`).
- Component APIs are in the `.d.ts` files under `node_modules/@dynatrace/strato-components/<category>/<component>/`.
- Platform-bound Strato pieces (e.g. `SegmentSelector`, which calls the SaaS platform) do not work here.

### Commits
- Conventional prefix, then a sentence that says what changes for the user: `feat: Show …`, `fix: Keep …`, `chore: …`.
- Never push to `upstream` (the SaaS repository); its push URL is disabled on purpose.

## Commands

```bash
npm install          # all workspaces
npm run dev          # BFF (watch) + Vite dev server with /api proxy
npm run build        # shared, web, server
npm run lint
npm run typecheck
npm test             # unit tests (vitest)
npm start            # run the built BFF (serves web/dist)
```
