# Nightly backup to another drive. Schedule it once (adjust paths), e.g.:
#   schtasks /Create /SC DAILY /ST 21:30 /TN "FloraPlot backup" /TR "powershell -ExecutionPolicy Bypass -File C:\floraplot\scripts\backup.ps1 -Dest D:\FloraPlotBackup"
param([Parameter(Mandatory=$true)][string]$Dest, [int]$Keep = 30)
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)
uv run --extra server python scripts/manage.py backup --dest $Dest --keep $Keep
uv run --extra server python scripts/manage.py check
