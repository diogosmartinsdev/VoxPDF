param([switch]$SkipVoice, [switch]$Tests)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    python scripts/diagnose.py
    if ($LASTEXITCODE) { throw 'O diagnóstico do Python falhou.' }
    python -c 'import sys; assert (3, 11) <= sys.version_info[:2] <= (3, 13)'
    if ($LASTEXITCODE) { throw 'Use Python x64 3.11 a 3.13.' }
    $nodeVersion = [version]((node --version).TrimStart('v'))
    if ($nodeVersion -lt [version]'22.12.0') { throw 'Use Node.js 22.12 ou posterior.' }
    if (!(Test-Path .venv/Scripts/python.exe)) {
        python -m venv .venv
        if ($LASTEXITCODE) { throw 'Falha ao criar o ambiente Python.' }
    }
    $pythonVox = (Resolve-Path .venv/Scripts/python.exe).Path
    $requirements = if ($Tests) { 'requirements-test.txt' } else { 'requirements.txt' }
    & $pythonVox -m pip install -r $requirements
    if ($LASTEXITCODE) { throw 'Falha na instalação Python.' }
    if (!$SkipVoice) {
        & $pythonVox -m backend.setup --voice
    } else {
        & $pythonVox -m backend.setup
    }
    if ($LASTEXITCODE) { throw 'Falha na preparação do banco ou da voz.' }
    Push-Location frontend
    try {
        if (Test-Path package-lock.json) { npm.cmd ci } else { npm.cmd install }
        if ($LASTEXITCODE) { throw 'Falha na instalação do frontend.' }
        npm.cmd run build
        if ($LASTEXITCODE) { throw 'Falha na compilação do frontend.' }
    } finally { Pop-Location }
    Write-Host 'Instalação concluída. Execute .\start.ps1.'
} finally { Pop-Location }
