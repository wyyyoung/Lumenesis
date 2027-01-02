param([switch]$OpenBrowser, [switch]$FullSnapshot)
$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
$taskName = if ($FullSnapshot) { 'gewulab-current-20270102.db' } else { 'four-projects.db' }
$taskSeed = Join-Path $taskRoot "demo/$taskName"
$taskRuntime = Join-Path $taskRoot '.runtime'
$taskDatabase = Join-Path $taskRuntime $taskName

if (-not (Test-Path -LiteralPath $taskSeed)) {
    throw 'Four-project demo snapshot is missing.'
}
New-Item -ItemType Directory -Path $taskRuntime -Force | Out-Null
if (-not (Test-Path -LiteralPath $taskDatabase)) {
    Copy-Item -LiteralPath $taskSeed -Destination $taskDatabase
}
$env:GEWULAB_DATABASE_URL = 'sqlite:///' + ($taskDatabase.Replace('\', '/'))
& (Join-Path $PSScriptRoot 'start.ps1') -OpenBrowser:$OpenBrowser
