# Swatch — personal sewing workshop

![Catalog on a phone](docs/screenshots/mobile-home-final.png)

A PWA for tracking fabrics and notions, planning sewing projects, timing
work, and calculating the full cost of each garment. The interface supports
**English and Russian** (switchable in Profile → Settings; browser language
is auto-detected). Default currency is KZT (₸) and is configurable.

## Release guide

Step-by-step release checklist (pre-flight checks, Docker Compose or
Cloudflare deployment, PWA update behaviour, backup and rollback) in Russian:
[`docs/release.md`](docs/release.md).

## Run with Docker Compose

```bash
cp .env.example .env   # replace POSTGRES_PASSWORD
docker compose up --build -d
```

App: http://localhost:8080 (port set by `HTTP_PORT` in `.env`).
Behind an HTTPS reverse proxy set `COOKIE_SECURE=true` and publish only the
frontend port; nginx proxies `/api/` to the backend on the same origin.

Local HTTPS (reverse proxy with a self-signed certificate, TLS 1.3):

```bash
bash scripts/gen-cert.sh            # or generate certificates your own way
bash -c "docker compose -f docker-compose.yml -f docker-compose.https.yml up -d"
# https://localhost:8443
```

On Windows run compose from Git Bash/WSL: PowerShell breaks relative paths
in the overlay volumes. In production use a certificate from a trusted CA
and `COOKIE_SECURE=true` in `.env`.

First sign-in: open the app — the form will offer to create the single owner
(there is no public registration yet), or use the CLI:

```bash
docker compose exec backend python -m app.cli create-owner --username owner
```

Migrations run automatically when the backend starts (`alembic upgrade head`).

## Cloudflare deployment (free tier)

An alternative implementation of the same app runs entirely on Cloudflare's
free tier: one Worker (API + frontend assets), D1 instead of PostgreSQL,
R2 + Images instead of Pillow and disk volumes. The API contract is identical,
so the frontend does not change. See [`docs/cloudflare.md`](docs/cloudflare.md)
for the step-by-step deployment guide and the access requirements
(`wrangler login` or an API token with Workers/D1/R2 edit rights).

CI/CD is configured in `.github/workflows/deploy-cloudflare.yml`: every push
to `main` runs the backend and frontend tests, then deploys to Cloudflare
via Wrangler (requires the `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` repository secrets).

## Local development

Backend (Python 3.12+, uv):

```bash
cd backend
uv sync
uv run uvicorn app.main:app --reload   # http://localhost:8000, OpenAPI: /docs
uv run pytest                          # tests run on SQLite, no PostgreSQL needed
DATABASE_URL=sqlite:///./dev.db uv run python -m app.cli create-owner --username owner
```

Frontend (Node 20+):

```bash
cd frontend
npm install
npm run dev       # http://localhost:5173 (proxies /api to :8000)
npm test          # Vitest unit tests
npm run test:e2e  # Playwright against the running stack (:8080)
npm run build     # production build + PWA
```

## Demo data

Only via an explicit command (never seeded into a working database automatically):

```bash
cd backend
uv run python -m app.cli seed-demo --username owner
```

## Backups

- From the UI: Profile → Backup → download the archive (data + photos, SHA-256).
- Server scripts: `scripts/backup.sh`, `scripts/verify-backup.sh <dir>`,
  `scripts/restore.sh <dir> --yes`. Details in [`docs/backup.md`](docs/backup.md);
  a verified restore on a separate stack is recorded in
  [`docs/restore-test.md`](docs/restore-test.md).

## Implemented scenarios

- Material catalog: photos (camera/gallery, multiple, main photo), masonry
  and list views, search and filters (bottom sheet on phones), sorting,
  extended fabric characteristics.
- Inventory: batches at different prices, physical fabric cuts (mm), cut
  splitting, reservations, consumption from a specific batch, operation
  journal, manual adjustments.
- Projects: validated status transitions, catalog and temporary materials,
  reservations, actual consumption, extra expenses, patterns, sewing
  journal, gallery, one-transaction completion with a cost snapshot.
- Client orders: client, contact, deadline, price and prepayment with the
  remaining balance; one order can contain several projects (a project
  still belongs to a single order), with a switchable "current" item being
  sewn now; profit sums the linked projects — planned before completion,
  actual from cost snapshots after every linked project is completed.
- Timer: one active session, pause/resume, stage changes, manual time,
  global timer bar, a central timer button in the bottom navigation,
  recovery after restart; offline actions go through an IndexedDB outbox
  and sync when the connection returns.
- Costing: planned vs. actual, Decimal calculations on the backend
  (integer tiyn in the Worker/D1 version), incomplete-calculation flag.
- Collections: materials, photos, links, notes; drag-and-drop ordering
  (touch-friendly); create a project from a collection.
- Shopping list: automatic deficits by project plus manual items; buying an
  item creates a batch and optionally reserves it for the project.
- Statistics, settings (language, currency, hourly rate, theme, categories,
  stages, project types), dark theme, PWA install.

## Known limitations

See `docs/architecture.md` ("Ограничения первой версии" — limitations of the
first version) and the P1/P2 list in `docs/roadmap.md`. Most internal
documentation is in Russian; this README is the English entry point.
