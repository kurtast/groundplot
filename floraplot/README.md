# FloraPlot

Private weed and plant photos for field crews.

A crew member photographs a plant, even with no signal. The phone sends it to the office when it can. An AI suggestion (BioCLIP on the Ryzen's RTX 2080 Super) comes back, and the crew confirms or corrects it on the spot. A senior reviewer signs off, and each site gets a one-click weed inspection PDF. Senior-approved photos become a clean training set for drone weed maps later.

FloraPlot is a separate app from GroundPlot. GroundPlot never sends photos anywhere; FloraPlot is built to send them, but only to your own server over your private Tailscale network.

```
 phones (crew app) ──HTTPS over Tailscale──▶ Ryzen (production, always on)
 seniors (review page in a browser) ───────▶   FloraPlot server + floraplot.gpkg + photos
                                               BioCLIP tagger on the RTX 2080 Super

 RTX 4090 PC (development) ── its own dev copy with throwaway data; code goes to the Ryzen via git
```

## Machines

| Machine | Role |
|---|---|
| **Ryzen + RTX 2080 Super** | Production. Runs the server, holds the only real database and photos, runs the tagger. Always on. |
| **RTX 4090 PC** | Development. Runs a separate dev copy (`scripts\start_dev.ps1`) with its own throwaway data. Later: training detectors and drone heatmaps. |

The dev copy never points at the Ryzen's database. Changes reach production through git (see "Updating the Ryzen").

## What's in here

| Folder | What it is |
|---|---|
| `server/` | FastAPI server: API, database, PDFs. Runs on the Ryzen box. |
| `app/` | Crew phone app (installable web app, works offline). Served by the server at `/app/`. |
| `review/` | Senior review page. Served at `/review/`. |
| `tagger/` | BioCLIP worker. Runs on the Ryzen's 2080 Super next to the server; pulls photos and posts scores back. |
| `scripts/` | `manage.py` admin commands and Windows start/backup scripts. |
| `species_catalog.json` | Starting species list with Alberta regulatory status (see "Species statuses" below). |
| `CLAUDE.md` | Rules for changing the code (read by Claude Code). |

## Set up the server (Ryzen, once)

1. **Tailscale:** install it on the Ryzen box, the 4090 and every crew phone. In the Tailscale admin console, turn on **MagicDNS** and **HTTPS certificates**.
2. **uv:** install [uv](https://docs.astral.sh/uv/). Then, in this folder:
   ```powershell
   $env:FLORAPLOT_DATA_DIR = "D:\FloraPlotData"     # keep data outside the code folder
   uv run --extra server python scripts/manage.py init
   ```
3. **HTTPS address:** put HTTPS in front of the server. This gives it `https://<ryzen-name>.<tailnet>.ts.net`, reachable only inside your tailnet:
   ```powershell
   tailscale serve --bg 8765
   ```
4. **Start it:** run `powershell -ExecutionPolicy Bypass -File scripts\start_server.ps1`. To start it at login, use Task Scheduler.
5. **Accounts:**
   ```powershell
   uv run --extra server python scripts/manage.py add-user kurt --role sr  --url https://ryzen.your-tailnet.ts.net
   uv run --extra server python scripts/manage.py add-user tech1 --role crew --url https://ryzen.your-tailnet.ts.net --qr
   uv run --extra server python scripts/manage.py add-user tagger --role tagger
   ```
   Each command prints a token once. Crew members get a **phone setup link** (or a QR code with `--qr`). Open it on their phone with Tailscale on, then "Add to Home Screen". Lost phone? Run `manage.py revoke tech1`.

## Set up the tagger (Ryzen's RTX 2080 Super, once)

BioCLIP needs well under 2 GB of the card's 8 GB, and tags a photo in a fraction of a second.

```powershell
uv run --extra tagger python -c "import torch; print(torch.cuda.is_available())"
# if False, install the CUDA build of torch:
uv pip install torch --index-url https://download.pytorch.org/whl/cu124
$env:FLORAPLOT_URL = "http://127.0.0.1:8765"          # same machine as the server
$env:FLORAPLOT_TAGGER_TOKEN = "<tagger token>"
powershell -ExecutionPolicy Bypass -File scripts\start_tagger.ps1
```

The first run downloads the BioCLIP weights from Hugging Face. To try BioCLIP 2 (also fits on 8 GB), set `FLORAPLOT_MODEL=hf-hub:imageomics/bioclip-2`. To move the tagger to another PC later, run it there with `FLORAPLOT_URL` set to the Ryzen's `https://…ts.net` address. Nothing else changes.

## Development on the RTX 4090

```powershell
powershell -ExecutionPolicy Bypass -File scripts\start_dev.ps1
```

This starts a dev server on port 8766 with its own `dev_data\` folder, makes fresh dev logins, starts the tagger on the 4090, and prints links for the review page and crew app. The server reloads when you edit `server\`; refresh the browser after editing `app\` or `review\`.

- **Test on a phone:** run `tailscale serve --bg --https=8443 8766` on the 4090 once, then open `https://<4090-name>.<tailnet>.ts.net:8443/app/#enrol=<dev crew token>`.
- **Tests:** run them before pushing (see "Tests").
- **Real data:** never point the dev copy at it. If you need realistic data, copy a backup snapshot into `dev_data\` (rename it `floraplot.gpkg`).

## Updating the Ryzen

```powershell
git pull                                         # on the Ryzen, in the repo folder
uv run --extra server python scripts/manage.py init   # applies any database additions, safe to re-run
# restart start_server.ps1 and start_tagger.ps1
```

Take a backup first (`manage.py backup`). When `app\` changes, bump `CACHE` in `app\sw.js` so phones pick up the new version.

## Daily use

- **Crews:** enter the site ID, then tap **Photograph a plant**.
  - Pick the growth stage and patch size.
  - Take up to 4 views. The bar fills only for genuinely new angles.
  - For big patches, walk the edge and drop corners.
  - **No regulated weeds here** records a clean-site check.
  - **Check AI suggestions** shows the top 3 guesses. Pick one, or choose "Not listed".
- **Seniors:** open `https://…ts.net/review/`.
  - The queue puts these first: Prohibited Noxious, unknown plants, crew-vs-AI disagreements and crew flags.
  - The other tabs are bulk approve (crew agreed with a High-confidence AI call), add a new species, dataset readiness, crew scores, and site PDFs.
- **QGIS:** add `floraplot.gpkg` as a layer. You'll see `observations` (points), `patch_polygons`, plus `photos`, `species` and `observation_reviews` tables. All are in **EPSG:2955** (NAD83(CSRS) / UTM 11N). It's safe to keep open while the server runs.

## Backups

```powershell
uv run --extra server python scripts/manage.py backup --dest D:\FloraPlotBackup
```

This takes a consistent database snapshot (safe while the server runs) and copies new photos. It never deletes photos from the backup, and keeps 30 database snapshots. `scripts\backup.ps1` shows how to schedule it nightly. Put backups on a different drive.

## Species statuses

`species_catalog.json` follows the Alberta Weed Control Regulation list effective **January 28, 2026**. That update moved perennial sow-thistle and creeping bellflower off the provincial list; FloraPlot keeps them as "watch" species.

The statuses were read from the office consolidation by an automated reader. **Have a person check them against the official schedule before the first client report.** Then set `"confirmed_by_person": true` in the file and run `manage.py catalog-import`. Until then, the PDF says the statuses haven't been confirmed.

## Tuning the AI confidence labels

Crews and PDFs see **High / Medium / Low / Unknown**, never raw scores. The cut-offs are guesses until you have data. After 50–100 senior-approved records, run:

```powershell
uv run --extra server python scripts/manage.py calibrate
```

Then adjust `FLORAPLOT_UNKNOWN_SIMILARITY`, `FLORAPLOT_HIGH_PROBABILITY` and `FLORAPLOT_MEDIUM_PROBABILITY` if needed.

## Settings (environment variables)

| Variable | Default |
|---|---|
| `FLORAPLOT_DATA_DIR` | `./floraplot_data` |
| `FLORAPLOT_PORT` | `8765` (always on 127.0.0.1) |
| `FLORAPLOT_MAX_UPLOAD_BYTES` | 25 MB |
| `FLORAPLOT_UNKNOWN_SIMILARITY` | 0.24 |
| `FLORAPLOT_HIGH_PROBABILITY` / `_MEDIUM_PROBABILITY` | 0.70 / 0.40 |
| `FLORAPLOT_TARGET_PER_SPECIES` | 40 senior-verified records |

## Tests

```powershell
uv run --extra server --extra dev python -m pytest      # server + tagger (fake model) + GeoPackage check in GDAL
npm install; npm test                                    # crew app outbox
```

## Known limits

- Phone GPS is ±3–10 m. Converting WGS84 to NAD83(CSRS) has no epoch, so it's good to about 1–2 m. That's fine for phones; revisit for RTK.
- Phone altitude goes in `elev_m` as reported. It isn't comparable to RTK elevations.
- Patch outlines are walked, not drawn on a map.
- Not built yet: offline map tiles and map-tap outlines, iNaturalist pre-seed, the crew plant training guide, drone heatmaps and the VLP-16 gun.

## License

AGPL-3.0-only, like GroundPlot. FloraPlot is not GroundPlot and doesn't use its name or logo.
