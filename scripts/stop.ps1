$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
$taskManifest = Join-Path $taskRoot '.runtime/processes.json'
if (-not (Test-Path $taskManifest)) { Write-Output 'No managed services.'; exit }
$taskEntries = Get-Content -LiteralPath $taskManifest -Raw | ConvertFrom-Json
$taskSnapshot = @(Get-CimInstance Win32_Process)
function Get-ChildProcessIds([int]$ParentId) {
    foreach ($taskChild in $taskSnapshot | Where-Object { $_.ParentProcessId -eq $ParentId }) {
        Get-ChildProcessIds $taskChild.ProcessId
        [int]$taskChild.ProcessId
    }
}
foreach ($taskEntry in $taskEntries) {
    $taskProcess = Get-Process -Id $taskEntry.id -ErrorAction SilentlyContinue
    $taskExpected = [datetime]$taskEntry.started
    if ($taskProcess -and $taskProcess.StartTime.ToUniversalTime().Ticks -eq $taskExpected.ToUniversalTime().Ticks) {
        $taskIds = @(Get-ChildProcessIds $taskProcess.Id) + @($taskProcess.Id)
        foreach ($taskId in $taskIds) {
            Stop-Process -Id $taskId -ErrorAction SilentlyContinue
        }
        foreach ($taskId in $taskIds) {
            Wait-Process -Id $taskId -Timeout 10 -ErrorAction SilentlyContinue
        }
    }
}
Remove-Item -LiteralPath $taskManifest
Write-Output 'Gewulab services stopped.'
