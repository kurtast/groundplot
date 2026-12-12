# FloraPlot: rules for anyone (including Claude Code) changing this code

FloraPlot is a private weed and plant photo system for field crews:

- `app/`: crew phone app (PWA, no build step). `core.js` holds all storage and sync logic; `index.html` is the UI.
- `review/`: senior review page (one HTML file, no build step).
- `server/`: FastAPI server on the always-on Ryzen box. It is the only writer to the database.
- `tagger/`: BioCLIP worker, normally on the same Ryzen (RTX 2080 Super). It talks to the server over HTTP(S) like any client and never touches the database.
- Development happens on the RTX 4090 PC with `scripts/start_dev.ps1` and its own `dev_data/`. Never point dev at the production database.
- `scripts/manage.py`: admin commands (users, backups, catalog, calibration).

## Data and coordinates

- The database is `floraplot_data/floraplot.gpkg`, a real GeoPackage that QGIS opens. Treat it as SQLite: insert or update single rows inside `db.write_tx`.
  - Never rewrite or drop a table, never write the whole file, never use geopandas `to_file` on it.
  - New layers must be registered in `db._LAYERS`.
- The working CRS is **EPSG:2955, NAD83(CSRS) / UTM zone 11N**. EPSG:3157 is zone 10N, which is wrong for the Peace Country. Never store WGS84 geometry in a layer.
- Geometry blobs are written by `geo.gpkg_blob`. Keep 2D only; elevation lives in the `elev_m` column.
- `species.latin` is a permanent key. Don't rename or delete species; set `active = 0` instead.
- `UNKNOWN` and `NONE_OBSERVED` are pseudo-species. They are never in the catalog and never training-eligible.
- Business rules live in `server/service.py`. Routes in `app.py` stay thin.

## Review chain (don't weaken it)

- The AI, crew and senior calls each keep their own columns (`ai_*`, `crew_*`, `sr_*`). `refresh_obs()` works out the current answer as senior > crew > AI.
- Every change of species or status writes an `observation_reviews` row.
- Only `sr_review(decision="approve")` sets `training_eligible = 1`. `sync_training()` keeps `floraplot_data/training/` exactly in step with the database.
- After senior sign-off, crew screens and detail edits are logged but not applied.
- Prohibited Noxious, Unknown, crew disagreement, crew flags and senior send-backs always land in `NEEDS_SR_CHECK`.
- Multi-angle shots are several photos of one observation. Count observations, not photos, in readiness and scores.

## Security

- Auth is a per-person bearer token. The database stores only its SHA-256 (`auth.py`). Never log tokens, put them in URLs other than the one-time setup link, or commit them.
- Roles: `crew` (own records only), `sr` (everything), `tagger` (claim, download photos, post results). Check the role in a dependency on every route.
- The server binds `127.0.0.1`; HTTPS comes from `tailscale serve`. Don't add `0.0.0.0` defaults, CORS, or any public endpoint other than `/health` (which returns no secrets).
- Validate everything from clients:
  - UUIDs with `clean_uuid`
  - site IDs with `sanitize_site_id`
  - text with `clean_text`
  - numbers with `clean_float`
  - file paths with `safe_child`
  - images through `imaging.clean_jpeg` (re-encode, strip EXIF, size limits)
- Use parameterized SQL only. The only f-string SQL allowed is fixed column lists written in code.
- Write endpoints accept an `op_uuid` and go through `run_op` so retries from flaky rural signal are applied once.
- No shell calls with user data. No new third-party network calls from the app or the server.

## Crew app

- Everything goes into the IndexedDB outbox first, then `sync()` sends it in order. Never send directly from a button handler.
- Never drop a photo because GPS, compass or the multi-angle check failed. Save it and mark it.
- Write field-first wording: short, plain, for someone in gloves.
- When `app/` changes, bump `CACHE` in `app/sw.js`.

## Tests

Every change needs a test:

- `python -m pytest`: server and tagger. It includes a GDAL check that the GeoPackage opens and keeps all its layers.
- `npm test`: crew app outbox (Node + fake-indexeddb).
