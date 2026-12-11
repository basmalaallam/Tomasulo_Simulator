$ErrorActionPreference = 'Stop'
try {
    if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'Tomasulo.jar'))) {
        & (Join-Path $PSScriptRoot 'build.ps1')
    }
    $javaLauncher = Join-Path $PSScriptRoot 'runtime\bin\javaw.exe'
    if (-not (Test-Path -LiteralPath $javaLauncher)) {
        . (Join-Path $PSScriptRoot 'tools\Find-Jdk.ps1')
        $javaLauncher = Join-Path (Get-JavaBuildHome) 'bin\javaw.exe'
    }
    Start-Process -FilePath $javaLauncher -ArgumentList @('-jar', ('"' + (Join-Path $PSScriptRoot 'Tomasulo.jar') + '"')) -WorkingDirectory $PSScriptRoot -WindowStyle Hidden
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    Read-Host 'Press Enter to close'
    exit 1
}
