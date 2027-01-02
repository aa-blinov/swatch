<p align="center">
  <a href="https://lapka.blinov.monster"><img src="docs/screenshots/en-cover.webp" alt="Lapka: fabrics, ideas, orders and sewing costs" width="720"></a>
</p>

<h1 align="center">Lapka (Лапка)</h1>

<p align="center">
  A phone-first PWA for home sewers and small ateliers: fabric stash, ideas, projects, client orders and the real cost of every garment.
</p>

<p align="center">
  <a href="https://github.com/aa-blinov/lapka/actions/workflows/ci.yml"><img src="https://github.com/aa-blinov/lapka/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/aa-blinov/lapka/releases"><img src="https://img.shields.io/github/v/release/aa-blinov/lapka" alt="Release"></a>
</p>

<p align="center">
  <a href="https://lapka.blinov.monster"><b>Open the app</b></a> · <a href="README.ru.md">Русская версия</a> · <a href="docs/architecture.md">Architecture</a> · <a href="docs/release.md">Deployment</a>
</p>

*Lapka* is Russian for a cat's paw and also for a sewing machine's presser foot.
The interface is available in Russian and English.

| Materials | Ideas | Project cost | Orders |
|---|---|---|---|
| ![Fabric catalog](docs/screenshots/en-phone-materials.webp) | ![Idea board](docs/screenshots/en-phone-ideas.webp) | ![Cost and client price](docs/screenshots/en-phone-cost.webp) | ![Client orders](docs/screenshots/en-phone-orders.webp) |

<details>
<summary>More screens: project, receipt, dark theme, desktop</summary>

| Project | Receipt | Dark theme |
|---|---|---|
| ![Project materials](docs/screenshots/en-phone-project.webp) | ![Printable receipt](docs/screenshots/en-phone-document.webp) | ![Dark theme](docs/screenshots/en-dark-materials.webp) |

![Catalog on a desktop](docs/screenshots/en-desktop-materials.webp)

</details>

All names and numbers on the screenshots are made up.
[Photo credits](docs/screenshots/README.md).

## What it does

**Stash**
- Photo catalog of fabrics, notions and threads with search, filters and categories.
- Batches with their own prices and physical cuts in millimetres. Two cuts of 1 m never pretend to be 2 m.
- Reservations for projects, write-offs from a specific batch, an operation journal and a shopping list of what is missing.

**Ideas**
- Boards with photos, links, notes and fabrics, plus one feed across all boards.
- Public Pinterest boards are imported by link and synced in the background.
- An idea turns into a project in one tap.

**Projects**
- Planned and actual materials, work stages, patterns with PDF, and a photo journal.
- A timer that survives a restart and keeps working offline.
- Planned and actual cost. When a project is completed, its cost is frozen and later price changes do not rewrite it.

**Orders**
- Clients and measurements, fittings, deadlines, several garments per order, curtain window sizes.
- Payments with method and date, remaining debt, refunds.
- Client price from cost plus markup, and expected profit.
- Receipt, invoice and completion act, ready to print or save as PDF.
- Separate helper logins: they take orders and payments but do not see costs, profit or stock. Piecework pay for sewers.

**Everything else**
- Installable PWA, light and dark themes, form drafts that survive closing the app, undo and trash for deletions.
- [MCP server](https://modelcontextprotocol.io) at `/mcp` with 41 tools, OAuth 2.1 and personal tokens, so an AI assistant can work with your workshop.
- CSV export and a full archive with data and photos.

## Run it yourself

You need Docker with Compose.

```bash
git clone https://github.com/aa-blinov/lapka.git
cd lapka
cp .env.example .env        # set a strong POSTGRES_PASSWORD
docker compose up --build -d
```

Open http://localhost:8080 and register. Migrations run on start.

Before exposing it to the internet, put it behind HTTPS and set `COOKIE_SECURE=true`.
Set `ALLOW_REGISTRATION=false` once your accounts exist if you do not want strangers to sign up. `MEDIA_QUOTA_BYTES` limits photo and file storage per account (1 GB by default).
All settings are listed in [`.env.example`](.env.example).
The full guide, including zero-downtime deployment on Dokploy, is in [`docs/release.md`](docs/release.md) (Russian).

## Development

Backend: Python 3.12+ and [uv](https://docs.astral.sh/uv/).

```bash
cd backend
uv sync
uv run alembic upgrade head              # creates a local SQLite database
uv run uvicorn app.main:app --reload     # http://localhost:8000, OpenAPI at /docs
```

Frontend: Node 24.

```bash
cd frontend
npm ci
npm run dev                              # http://localhost:5173, proxies /api to :8000
```

Checks, the same ones CI runs on every push:

```bash
cd backend && uv run pytest -q && uv run ruff check app tests
cd frontend && npm run typecheck && npm test && npm run build
```

Sample data is added only on request: `uv run python -m app.cli seed-demo --username <login>`.

## How it is built

| Part | Stack |
|---|---|
| Frontend | React 19, TypeScript, Vite, MUI 7 (Material Design 3), TanStack Query and Router, Workbox |
| Backend | FastAPI, SQLAlchemy, Alembic, Pillow |
| Data | PostgreSQL 17, photos on a volume as WebP without EXIF |
| Delivery | Docker Compose, nginx, GitHub Actions, Dokploy |

```text
backend/         API, business logic, MCP server, migrations, tests
frontend/        PWA
infrastructure/  nginx configs and the frontend publish script
scripts/         backup, restore, local certificate
docs/            architecture, deployment, UX notes, review rounds
```

Some internal names (cookies, database, volumes) still say `swatch`, the project's first working title.
They stay on purpose: renaming them would sign everyone out or detach existing data.

## Documentation

Most internal docs are in Russian.

- [Product and principles](PRODUCT.md)
- [Architecture and business invariants](docs/architecture.md)
- [Deployment, rollback, zero downtime](docs/release.md)
- [Backups](docs/backup.md) and a [verified restore](docs/restore-test.md)
- [UI components](docs/components.md)
- [Roadmap](docs/roadmap.md)
- [Review rounds](docs/review-rounds): simulated atelier personas walk through the app, and their findings become fixes

## Limits

- Offline, the app opens and the timer works. Catalog and stock changes need a connection.
- Receipts are not fiscal documents.
- Cutting layouts are not calculated. Cuts are tracked by size only.
