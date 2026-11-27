$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    if (!(Test-Path .venv/Scripts/python.exe)) {
        throw 'Execute setup.ps1 antes de instalar as vozes Kokoro.'
    }
    $pythonVox = (Resolve-Path .venv/Scripts/python.exe).Path
    & $pythonVox -m pip install -r requirements-natural.txt
    if ($LASTEXITCODE) { throw 'Falha ao instalar a biblioteca Kokoro.' }
    & $pythonVox -m backend.setup --natural-voices
    if ($LASTEXITCODE) { throw 'Falha na preparacao ou no teste das vozes Kokoro.' }
    Write-Host 'Vozes Kokoro prontas. Inicie o VoxPDF e escolha Dora, Alex ou Santa.'
} finally { Pop-Location }
