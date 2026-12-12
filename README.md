# GroundPlot

**Photo location plans, straight from the field.**

GroundPlot turns site photos into report-ready photo location plans on your phone: numbered stations on satellite imagery, arrows showing where the camera faced, site diagrams with a reclamation/ESA symbol library, a photo log, and client-ready PDF/Word output. Everything is processed **on-device** — no server, no accounts, photos never leave your phone.

Live app: **https://groundplot.ca/app** · Guide: **https://groundplot.ca/guide.html**

## Why it exists

Environmental field work (reclamation checks, Phase 1/2 ESAs, spill response, annual monitoring) ends in a report with a photo location figure and a photo appendix. Making those the usual way means an evening with GIS software and a word processor. GroundPlot does it on the tailgate before you leave site.

## Features

- **Live capture** — GPS + compass stamped on every shot, lens switching, pinch-to-zoom, portrait/landscape, voice-dictated descriptions
- **Station map** — numbered pins with facing arrows, same-spot grouping, drag to correct, walked-path breadcrumb
- **Repeat photos** — ghost last year's shot in the viewfinder, get guided back to the spot, print ORIGINAL/REPEAT pairs
- **Site diagrams** — lines, areas, freehand, dimension labels, Rec/Phase 1/Phase 2 symbol libraries, auto legend
- **Site plans** — drop in a plan image or PDF page, calibrate scale, work without GPS
- **Offline** — download map tiles ahead; everything else already works without service
- **Projects** — autosave with crash recovery, single-file save/share, merge two techs' work
- **Output** — figure + log + per-photo appendix sheets to PDF; DOCX, CSV, KML, GeoJSON, Shapefile export; UTM support

## Architecture (deliberately boring)

- `app/index.html` — the entire application: inline CSS + JS, no build step, no framework
- `app/sw.js` — service worker (offline shell + tile cache)
- Runtime libraries ship with the app in `app/vendor/` (no CDN at runtime): [Leaflet](https://leafletjs.com) 1.9.4, [JSZip](https://stuk.github.io/jszip/) 3.10.1, [exifr](https://github.com/MikeKovarik/exifr) 7.1.3, html2canvas-pro, pdf.js, qrcodejs — see `app/vendor/README.md`
- All file formats (DOCX, Shapefile, KML, GeoJSON, project zips) are generated client-side
- `site/` — the groundplot.ca pages around the app (landing page, guide, privacy, robots, sitemap)

One file means anyone can read the whole app top to bottom, and deployment is "copy the app folder to any static host". We intend to keep it that way.

## Run it locally

Any static server works, but the **camera and GPS require a secure context** (HTTPS or localhost):

```bash
npx serve app        # then open http://localhost:3000
# or
python3 -m http.server -d app 8000
```

## Deployment

groundplot.ca is hosted on Netlify. `netlify.toml` runs `scripts/build-site.sh`, which copies `site/` to the root and `app/` to `/app/` in `dist/` (no bundler, no dependencies). To preview the whole site locally: `npm run serve:site`.

When you ship an app change, bump `GP_BUILD` in `app/index.html` and `CACHE` in `app/sw.js` together so installed phones pick up the update. Guide changelog entries live in `site/guide.html`.

## Tests

A jsdom-based suite covers capture, grouping, popups, measuring, printing, exports, merging, templates, and autosave crash recovery:

```bash
npm install
npm test             # runs every suite in tests/
```

## Pro licensing — an honest note

The hosted app sells a one-time Pro license (clean client-ready PDFs, DOCX/GIS exports, cover pages) at [groundplot.ca](https://groundplot.ca). The gate is client-side and this repo contains it; you can trivially bypass it in your own build, and that's fine — AGPL means you may. If GroundPlot saves you report evenings, buying a license or contributing fixes is how the project keeps moving.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Short version: file an issue first for anything non-trivial, keep the single-file/no-build architecture, and every change needs a test.

## Security

See [SECURITY.md](SECURITY.md) — private disclosure contact and scope.

## License & trademarks

- Code: **AGPL-3.0-only** — see [LICENSE](LICENSE). If you run a modified version as a service, you must offer its source to your users.
- The **GroundPlot name and logo are not licensed** — see [TRADEMARKS.md](TRADEMARKS.md). Forks must use a different name and logo.

Copyright © 2026 Kurt Pettersen
