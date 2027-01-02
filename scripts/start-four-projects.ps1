param([switch]$OpenBrowser)
$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
$taskSeed = Join-Path $taskRoot 'demo/four-projects.db'
$taskRuntime = Join-Path $taskRoot '.runtime'
$taskDatabase = Join-Path $taskRuntime 'four-projects.db'

if (-not (Test-Path -LiteralPath $taskSeed)) {
    throw 'Four-project demo snapshot is missing.'
}
New-Item -ItemType Directory -Path $taskRuntime -Force | Out-Null
if (-not (Test-Path -LiteralPath $taskDatabase)) {
    Copy-Item -LiteralPath $taskSeed -Destination $taskDatabase
}
$env:GEWULAB_DATABASE_URL = 'sqlite:///' + ($taskDatabase.Replace('\', '/'))
& (Join-Path $PSScriptRoot 'start.ps1') -OpenBrowser:$OpenBrowser
