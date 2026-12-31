$ErrorActionPreference = 'Stop'
$runtime = Join-Path $PSScriptRoot 'runtime'
$manifest = Join-Path $runtime 'processes.json'
$python = Join-Path $PSScriptRoot '../.venv/Scripts/python.exe'
$base = 'http://127.0.0.1:5181'

if (-not (Test-Path -LiteralPath (Join-Path $runtime 'demo.db') -PathType Leaf)) {
    throw 'Missing runtime/demo.db. Run build_demo.py first.'
}
if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'public/index.html') -PathType Leaf)) {
    throw 'Missing public/index.html. Build the demo library first.'
}
if (Test-Path -LiteralPath $manifest) { throw 'Demo already managed. Run the demo stop.ps1 before restarting.' }
$listeners = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
if (5181 -in $listeners.Port) { throw 'Port 5181 is already in use.' }

& $python (Join-Path $PSScriptRoot 'demo_server.py') upgrade
if ($LASTEXITCODE -ne 0) { throw 'Demo database migration failed.' }
$started = [datetime]::UtcNow
$processes = @()
try {
    foreach ($role in 'api', 'worker') {
        $processes += Start-Process -FilePath $python -ArgumentList '-u','demo_server.py',$role `
            -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru `
            -RedirectStandardOutput (Join-Path $runtime "$role.out.log") -RedirectStandardError (Join-Path $runtime "$role.err.log")
        $processes | ForEach-Object { @{ id = $_.Id; ticks = $_.StartTime.ToUniversalTime().Ticks.ToString() } } |
            ConvertTo-Json | Set-Content -LiteralPath $manifest -Encoding UTF8
    }
    for ($i = 0; $i -lt 40; $i++) {
        if ($processes.HasExited -contains $true) { throw 'Demo process exited. See runtime/*.err.log.' }
        try {
            $health = Invoke-RestMethod "$base/api/v1/health" -TimeoutSec 2
            $worker = Invoke-RestMethod "$base/api/v1/analysis/worker" -TimeoutSec 2
            $model = Invoke-RestMethod "$base/api/v1/assistant/config" -TimeoutSec 2
            if ($health.status -eq 'ok' -and $worker.status -eq 'ok' -and $model.configured -eq $false -and
                ([datetimeoffset]$worker.heartbeat_at).UtcDateTime -ge $started) {
                Write-Output "Workspace: $base/   Demo library: $base/demo/"
                return
            }
        } catch {}
        Start-Sleep -Milliseconds 500
    }
    throw 'Demo health checks timed out. See runtime/*.err.log.'
} catch {
    & (Join-Path $PSScriptRoot 'stop.ps1')
    throw
}
