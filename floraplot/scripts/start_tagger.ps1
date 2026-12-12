# Start the BioCLIP tagger (normally on the Ryzen, next to the server), from the floraplot folder:
#   $env:FLORAPLOT_URL = "http://127.0.0.1:8765"
#   $env:FLORAPLOT_TAGGER_TOKEN = "<token from: manage.py add-user gpu --role tagger --token-only>"
#   powershell -ExecutionPolicy Bypass -File scripts\start_tagger.ps1
# First run only: install the CUDA build of torch into the uv environment, e.g.
#   uv pip install torch --index-url https://download.pytorch.org/whl/cu124
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)
if (-not $env:FLORAPLOT_URL -or -not $env:FLORAPLOT_TAGGER_TOKEN) {
  throw "Set FLORAPLOT_URL and FLORAPLOT_TAGGER_TOKEN first (see README)."
}
uv run --extra tagger python tagger/tagger.py
