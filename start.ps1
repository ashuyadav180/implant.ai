# Single-command launcher for OrthoIntelligence AI (Backend + Frontend)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "Cleaning up any stale processes on ports 8000 / 5173..." -ForegroundColor Cyan
foreach ($port in @(8000, 5173)) {
    Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique |
        ForEach-Object {
            if ($_ -and $_ -ne 0) {
                taskkill /PID $_ /T /F 2>$null | Out-Null
            }
        }
    for ($w = 0; $w -lt 15; $w++) {
        $still = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
        if (-not $still) { break }
        Start-Sleep -Milliseconds 300
    }
}

$BackendPy = Join-Path $Root "backend\.venv\Scripts\python.exe"
if (-not (Test-Path $BackendPy)) {
    throw "Backend Python virtualenv not found at $BackendPy"
}

Write-Host "Starting FastAPI backend on http://127.0.0.1:8000 ..." -ForegroundColor Cyan
$api = Start-Process -FilePath $BackendPy `
    -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000" `
    -WorkingDirectory (Join-Path $Root "backend") `
    -NoNewWindow -PassThru

$ready = $false
for ($i = 0; $i -lt 30; $i++) {
    if ($api.HasExited) {
        throw "Backend exited prematurely (exit code $($api.ExitCode))."
    }
    try {
        $resp = Invoke-RestMethod -Uri "http://127.0.0.1:8000/health" -Method GET -TimeoutSec 2
        if ($resp.status -eq "ok") {
            $ready = $true
            break
        }
    } catch {
        Start-Sleep -Seconds 1
    }
}

if (-not $ready) {
    Stop-Process -Id $api.Id -Force -ErrorAction SilentlyContinue
    throw "Backend failed to pass /health within 30 seconds."
}

Write-Host "Backend ready! Starting Vite frontend on http://localhost:5173 ..." -ForegroundColor Green
try {
    Set-Location (Join-Path $Root "frontend")
    npm run dev
} finally {
    if ($api -and !$api.HasExited) {
        Write-Host "Stopping FastAPI backend..." -ForegroundColor Yellow
        Stop-Process -Id $api.Id -Force -ErrorAction SilentlyContinue
    }
    Set-Location $Root
}
