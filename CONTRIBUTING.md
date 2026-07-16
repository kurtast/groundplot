# Contributing to GroundPlot

Thanks for helping — field software gets good through field feedback.

## Ground rules

1. **Open an issue before big changes.** Bug fixes can go straight to a PR; features and refactors need a conversation first so nobody wastes an evening.
2. **Keep the architecture.** One `app/index.html`, no build step, no framework, CDN-only runtime deps. PRs that introduce bundlers, transpilers, or npm runtime dependencies will be declined regardless of quality — the single readable file *is* the design.
3. **Privacy is non-negotiable.** Nothing may transmit user data anywhere. The only permitted network calls are map tiles, the three CDN libraries, and the Gumroad license verification the user explicitly triggers. A PR adding analytics, telemetry, or "phone home" of any kind will be closed.
4. **Every change ships with a test.** The suites in `tests/` run in jsdom (`npm test`). If your change is visual-only, a CSS-presence assertion is acceptable; behavior changes need behavior tests.
5. **Field-first wording.** UI copy speaks to people in coveralls, not developers: "Tap the map to place Station 1", not "Select insertion coordinates".

## Dev loop

```bash
npm install
npx serve app          # manual testing (camera/GPS need localhost or HTTPS)
npm test               # full suite
node --check <(awk '/^<script>$/{f=1;next}/^<\/script>/{f=0}f' app/index.html)   # syntax gate
```

When you change `app/index.html`, bump the cache name in `app/sw.js` (`groundplot-vNN`) so installed apps pick the change up.

## Sign-off

By submitting a PR you certify the [Developer Certificate of Origin](https://developercertificate.org/) — that the work is yours to contribute under AGPL-3.0. Add `Signed-off-by: Your Name <email>` to your commits (`git commit -s`).

## What we'd love help with

- Real-device quirks (specific phone models, camera/compass oddities) — even just a detailed issue is valuable
- Icon sets for adjacent trades (landscaping/property, utilities, agriculture)
- Translations of UI copy
- Accessibility passes
