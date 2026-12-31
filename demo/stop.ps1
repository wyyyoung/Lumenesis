$ErrorActionPreference = 'Stop'
$manifest = Join-Path $PSScriptRoot 'runtime/processes.json'
if (-not (Test-Path -LiteralPath $manifest)) { Write-Output 'No managed demo services.'; return }

foreach ($entry in (Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json)) {
    $process = Get-Process -Id $entry.id -ErrorAction SilentlyContinue
    if ($process -and $process.ProcessName -eq 'python' -and
        $process.StartTime.ToUniversalTime().Ticks.ToString() -eq $entry.ticks) {
        # The Windows venv launcher may run the interpreter as a child process.
        & "$env:SystemRoot\System32\taskkill.exe" /PID $process.Id /T /F | Out-Null
        if ($LASTEXITCODE -ne 0 -and -not $process.HasExited) { throw "Could not stop demo process $($process.Id)." }
        if (-not $process.WaitForExit(5000)) { throw "Demo process $($process.Id) is still running." }
    }
}
Remove-Item -LiteralPath $manifest
Write-Output 'Demo services stopped.'
