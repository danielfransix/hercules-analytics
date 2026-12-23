# Hercules Analytics

A standalone Windows-local app for reviewing MT5 account history. Run records from Hercules will be an optional read-only source. This first step sets up the frontend, local launcher and checks.

## Requirements

- Node.js 24 and npm
- uv and Python 3.14

## Frontend development

From the repository root:

```powershell
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run dev
```

Open the local URL printed by the development server.

## Build and launch

```powershell
npm.cmd --prefix frontend run build
uv run --locked python -m hercules_analytics
```

Open the loopback URL printed by the launcher. The production frontend is served from the compiled bundle.

## Checks

```powershell
npm.cmd --prefix frontend run check
uv run --locked python -m unittest discover -s tests -v
```

## Project references

- [Technical plan and build handoff](https://app.lunagraph.com/p/01a29f6b-8cfa-7b39-b3e8-17fe9c283c17?page=01a2a375-0aee-7d98-a2b8-7e5f11928715)
- [Screen requirements](https://www.figma.com/board/2nTw0tt7WmykNqmuQM1mOR/hercules?node-id=3-39)

Commit synthetic or sanitized fixtures only. Keep account credentials, raw broker exports, live ledgers and app state outside the repository.
