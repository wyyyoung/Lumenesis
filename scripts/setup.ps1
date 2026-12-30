$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
Push-Location $taskRoot
try {
    if (-not (Test-Path '.venv/Scripts/python.exe')) {
        python -m venv .venv
        if ($LASTEXITCODE -ne 0) { throw 'Cannot create Python environment' }
    }
    & ./.venv/Scripts/python.exe -m pip install -r backend/requirements.lock.txt
    if ($LASTEXITCODE -ne 0) { throw 'Backend dependency installation failed' }
    Push-Location frontend
    try {
        npm ci --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'Frontend dependency installation failed' }
    } finally { Pop-Location }
    Push-Location backend
    try {
        & ../.venv/Scripts/python.exe -m alembic upgrade head
        if ($LASTEXITCODE -ne 0) { throw 'Database migration failed' }
    } finally { Pop-Location }
    Write-Output 'Ready. Run ./scripts/start.ps1'
} finally { Pop-Location }
