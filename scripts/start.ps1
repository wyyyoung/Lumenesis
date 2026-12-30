param([switch]$OpenBrowser)
$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
$taskRuntime = Join-Path $taskRoot '.runtime'
$taskPython = Join-Path $taskRoot '.venv/Scripts/python.exe'
if (-not (Test-Path $taskPython) -or -not (Test-Path (Join-Path $taskRoot 'frontend/node_modules/vite/bin/vite.js'))) {
    throw 'Please run ./scripts/setup.ps1 first.'
}
function Test-LocalPort([int]$Port) {
    $taskClient = [Net.Sockets.TcpClient]::new()
    try { return $taskClient.ConnectAsync('127.0.0.1', $Port).Wait(700) -and $taskClient.Connected }
    catch { return $false }
    finally { $taskClient.Dispose() }
}
foreach ($taskPort in @(8000, 5174)) {
    if (Test-LocalPort $taskPort) { throw "Port $taskPort is already in use. Check the running service before starting." }
}
New-Item -ItemType Directory -Path $taskRuntime -Force | Out-Null
Push-Location (Join-Path $taskRoot 'backend')
try {
    & $taskPython -m alembic upgrade head
    if ($LASTEXITCODE -ne 0) { throw 'Database migration failed' }
} finally { Pop-Location }
$taskNode = (Get-Command node -ErrorAction Stop).Source
$taskProcesses = @()
try {
    $taskApi = Start-Process -FilePath $taskPython -ArgumentList '-m','uvicorn','app.main:app','--host','127.0.0.1','--port','8000' -WorkingDirectory (Join-Path $taskRoot 'backend') -WindowStyle Hidden -RedirectStandardOutput (Join-Path $taskRuntime 'backend.out.log') -RedirectStandardError (Join-Path $taskRuntime 'backend.err.log') -PassThru
    $taskProcesses += $taskApi
    $taskWorker = Start-Process -FilePath $taskPython -ArgumentList '-m','app.worker' -WorkingDirectory (Join-Path $taskRoot 'backend') -WindowStyle Hidden -RedirectStandardOutput (Join-Path $taskRuntime 'worker.out.log') -RedirectStandardError (Join-Path $taskRuntime 'worker.err.log') -PassThru
    $taskProcesses += $taskWorker
    $taskWeb = Start-Process -FilePath $taskNode -ArgumentList 'node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5174','--strictPort' -WorkingDirectory (Join-Path $taskRoot 'frontend') -WindowStyle Hidden -RedirectStandardOutput (Join-Path $taskRuntime 'frontend.out.log') -RedirectStandardError (Join-Path $taskRuntime 'frontend.err.log') -PassThru
    $taskProcesses += $taskWeb
    $taskReady = $false
    for ($taskAttempt = 0; $taskAttempt -lt 30; $taskAttempt++) {
        if ($taskApi.HasExited -or $taskWeb.HasExited -or $taskWorker.HasExited) { throw 'Service exited. See .runtime logs.' }
        try {
            $taskHealth = Invoke-RestMethod 'http://127.0.0.1:8000/api/v1/health' -TimeoutSec 2
            $taskPage = Invoke-WebRequest 'http://127.0.0.1:5174' -UseBasicParsing -TimeoutSec 2
            $taskAnalysis = Invoke-RestMethod 'http://127.0.0.1:8000/api/v1/analysis/worker' -TimeoutSec 2
            if ($taskHealth.status -eq 'ok' -and $taskPage.StatusCode -eq 200 -and $taskAnalysis.status -eq 'ok') { $taskReady = $true; break }
        } catch { Start-Sleep -Milliseconds 500 }
    }
    if (-not $taskReady) { throw 'Service startup timed out. See .runtime logs.' }
    @($taskProcesses | ForEach-Object { @{ id = $_.Id; started = $_.StartTime.ToUniversalTime().ToString('o') } }) | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $taskRuntime 'processes.json') -Encoding UTF8
    Write-Output 'Web: http://localhost:5174'
    Write-Output 'API: http://localhost:8000/docs'
    if ($OpenBrowser) { Start-Process 'http://localhost:5174' }
} catch {
    if ($taskProcesses.Count) {
        @($taskProcesses | ForEach-Object { @{ id = $_.Id; started = $_.StartTime.ToUniversalTime().ToString('o') } }) | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $taskRuntime 'processes.json') -Encoding UTF8
        & (Join-Path $PSScriptRoot 'stop.ps1')
    }
    throw
}
