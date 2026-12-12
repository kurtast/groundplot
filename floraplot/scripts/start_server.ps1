# Start the FloraPlot server on the Ryzen box (from the floraplot folder):
#   powershell -ExecutionPolicy Bypass -File scripts\start_server.ps1
# One-time HTTPS setup (Tailscale admin: enable MagicDNS + HTTPS certificates first):
#   tailscale serve --bg 8765
param(
  [int]$Port = 8765,
  [string]$DataDir = ""
)
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)
if ($DataDir) { $env:FLORAPLOT_DATA_DIR = $DataDir }
$env:FLORAPLOT_PORT = "$Port"

uv run --extra server python scripts/manage.py init
Write-Host "Starting FloraPlot on http://127.0.0.1:$Port (Tailscale Serve provides HTTPS)" -ForegroundColor Cyan
$proc = Start-Process -FilePath "uv" -ArgumentList @("run","--extra","server","uvicorn","server.app:app",
  "--host","127.0.0.1","--port","$Port","--proxy-headers") -PassThru -NoNewWindow
Start-Sleep -Seconds 4
try {
  $h = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 10
  Write-Host ("Health OK | species {0} | catalog {1} | photos waiting for tagger {2} | tagger last seen {3}" -f `
    $h.species, $h.catalog_version, $h.photos_waiting_for_tagger, $h.tagger_last_seen) -ForegroundColor Green
  if (-not $h.users_enrolled) { Write-Warning "No users yet: uv run --extra server python scripts/manage.py add-user NAME --role sr --url https://<this-pc>.ts.net" }
} catch {
  Write-Warning "Server didn't answer /health yet. Check the window output."
}
Write-Host "Server PID $($proc.Id). Stop with: Stop-Process -Id $($proc.Id)"
Wait-Process -Id $proc.Id
