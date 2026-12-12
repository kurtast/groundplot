# Development on the RTX 4090 box: a throwaway FloraPlot with its own data,
# never the real database on the Ryzen.
#   powershell -ExecutionPolicy Bypass -File scripts\start_dev.ps1
# Then open http://localhost:8766/review/ and http://localhost:8766/app/ (links are printed below).
# To test on a phone, run once on this PC:  tailscale serve --bg --https=8443 8766
param([int]$Port = 8766, [string]$DataDir = ".\dev_data", [switch]$NoTagger)
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)
$env:FLORAPLOT_DATA_DIR = (New-Item -ItemType Directory -Force -Path $DataDir).FullName
$env:FLORAPLOT_PORT = "$Port"

uv run --extra server python scripts/manage.py init | Out-Null
$sr   = uv run --extra server python scripts/manage.py add-user dev-sr --role sr --token-only
$crew = uv run --extra server python scripts/manage.py add-user dev-crew --role crew --token-only
$tag  = uv run --extra server python scripts/manage.py add-user dev-tagger --role tagger --token-only

$server = Start-Process -FilePath "uv" -ArgumentList @("run","--extra","server","uvicorn","server.app:app",
  "--host","127.0.0.1","--port","$Port","--reload","--reload-dir","server") -PassThru -NoNewWindow
Start-Sleep -Seconds 4
Write-Host ""
Write-Host "DEV server (data in $env:FLORAPLOT_DATA_DIR)" -ForegroundColor Cyan
Write-Host "  Review page: http://localhost:$Port/review/#token=$sr"
Write-Host "  Crew app:    http://localhost:$Port/app/#enrol=$crew"
Write-Host "  (New tokens each run; old dev tokens stop working.)"

if (-not $NoTagger) {
  $env:FLORAPLOT_URL = "http://127.0.0.1:$Port"
  $env:FLORAPLOT_TAGGER_TOKEN = $tag
  $tagger = Start-Process -FilePath "uv" -ArgumentList @("run","--extra","tagger","python","tagger/tagger.py") -PassThru -NoNewWindow
  Write-Host "  Tagger running on this PC's GPU (PID $($tagger.Id))"
}
Write-Host "Stop with Ctrl+C, then: Stop-Process -Id $($server.Id)$(if (-not $NoTagger) { ",$($tagger.Id)" })"
Wait-Process -Id $server.Id
