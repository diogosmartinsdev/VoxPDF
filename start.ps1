param([int]$Port = 8080, [switch]$Lan)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    if (!(Test-Path .venv/Scripts/python.exe) -or !(Test-Path frontend/dist/index.html)) {
        throw 'Execute setup.ps1 antes de iniciar.'
    }
    $bindAddress = '127.0.0.1'
    if ($Lan) {
        if ($env:VOXPDF_AUTH -notmatch '^[^:]+:.{12,}$' -or !$env:VOXPDF_ALLOWED_HOSTS -or $env:VOXPDF_ALLOWED_HOSTS.Contains('*')) {
            throw 'Configure VOXPDF_AUTH (usuário:senha de 12+ caracteres) e VOXPDF_ALLOWED_HOSTS (IP ou nome local).'
        }
        $bindAddress = '0.0.0.0'
    }
    ./.venv/Scripts/python.exe -m uvicorn backend.main:app --host $bindAddress --port $Port --timeout-graceful-shutdown 5
    if ($LASTEXITCODE) { throw 'O servidor encerrou com erro.' }
} finally { Pop-Location }
