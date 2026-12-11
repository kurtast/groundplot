#!/usr/bin/env sh
# Assemble the full groundplot.ca site into dist/:
#   site/*  -> /        (landing page, guide, privacy, robots, sitemap)
#   app/*   -> /app/     (the PWA itself)
# The root icons are copied from app/ so there is only one copy in the repo.
set -eu
cd "$(dirname "$0")/.."
rm -rf dist
mkdir -p dist/app
cp -R site/. dist/
cp -R app/. dist/app/
cp app/icon-192.png app/icon-512.png dist/
echo "built dist/ ($(find dist -type f | wc -l | tr -d ' ') files)"
