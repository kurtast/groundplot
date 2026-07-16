# Security Policy

## Reporting

Email **kpettersen70@gmail.com** with "SECURITY" in the subject. Please do not open a public issue for anything exploitable. You'll get a reply within a few days; fixes ship in the next release (users receive them automatically via the service worker).

## Scope

GroundPlot is a client-side app with no server and no accounts, so the interesting surface is:

- **Malicious project files** — `.groundplot` zips are attacker-controllable input. Shape data passes through a whitelist (`sanitizeShape`), colors through `sanColor`, filenames through `zipSafe`. Bypasses of these are in scope.
- **Malicious images / EXIF** — parsed by exifr; anything that turns EXIF into script execution is in scope.
- **XSS via user text** — descriptions, labels, and custom columns are rendered with `esc()`/`textContent`; any sink that isn't is a bug.
- **CSP** — the app ships a Content-Security-Policy meta restricting scripts to the three named CDNs.

Out of scope: bypassing the client-side Pro gate (documented, not a vulnerability), and issues requiring a compromised device or browser.
