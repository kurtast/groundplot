# Vendored libraries

Shipped with the app (instead of loaded from a CDN) so a first launch in poor
signal can't leave the map or photo reading broken. Copied unmodified from npm:

| File | Package | Version | License |
|---|---|---|---|
| leaflet.min.js, leaflet.min.css, images/ | leaflet (dist/leaflet.js, dist/leaflet.css) | 1.9.4 | BSD-2-Clause |
| jszip.min.js | jszip | 3.10.1 | MIT or GPL-3.0 |
| exifr.full.umd.min.js | exifr (dist/full.umd.js) | 7.1.3 | MIT |
| html2canvas-pro.min.js | html2canvas-pro | 2.6.6 | MIT |
| pdf.min.js, pdf.worker.min.js | pdfjs-dist (build/) | 3.11.174 | Apache-2.0 |
| qrcode.min.js | qrcodejs | 1.0.0 | MIT |

To update one, replace the file, bump the version here and in app/sw.js, and
bump the service-worker cache name.
