$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'tools\Find-Jdk.ps1')
if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'Tomasulo.jar'))) { & (Join-Path $PSScriptRoot 'build.ps1') }
$javaBuildHome = Get-JavaBuildHome
$javaTestTemp = Join-Path $PSScriptRoot ('.test-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $javaTestTemp | Out-Null
try {
    $javaTestSources = @(Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'test') -Recurse -Filter '*.java' -File | ForEach-Object { $_.FullName })
    & (Join-Path $javaBuildHome 'bin\javac.exe') --release 17 -encoding UTF-8 -cp (Join-Path $PSScriptRoot 'Tomasulo.jar') -d $javaTestTemp @javaTestSources
    if ($LASTEXITCODE -ne 0) { throw 'Test compilation failed.' }
    $javaRuntime = Join-Path $PSScriptRoot 'runtime\bin\java.exe'
    if (-not (Test-Path -LiteralPath $javaRuntime)) { $javaRuntime = Join-Path $javaBuildHome 'bin\java.exe' }
    $javaTestClasspath = (Join-Path $PSScriptRoot 'Tomasulo.jar') + [IO.Path]::PathSeparator + $javaTestTemp
    New-Item -ItemType Directory -Force -Path (Join-Path $PSScriptRoot 'docs') | Out-Null
    & $javaRuntime -cp $javaTestClasspath tomasulo.RunTests (Join-Path $PSScriptRoot 'test\scenarios.txt') 2>&1 | Tee-Object -FilePath (Join-Path $PSScriptRoot 'docs\test-results.txt')
    if ($LASTEXITCODE -ne 0) { throw 'Tests failed. See docs\test-results.txt.' }
} finally {
    $javaAllowedRoot = [IO.Path]::GetFullPath($PSScriptRoot) + [IO.Path]::DirectorySeparatorChar
    $javaResolvedTemp = [IO.Path]::GetFullPath($javaTestTemp)
    if (-not $javaResolvedTemp.StartsWith($javaAllowedRoot, [StringComparison]::OrdinalIgnoreCase) -or -not ([IO.Path]::GetFileName($javaResolvedTemp)).StartsWith('.test-')) {
        throw 'Refusing to clean an unexpected test directory.'
    }
    if (Test-Path -LiteralPath $javaResolvedTemp) { Remove-Item -LiteralPath $javaResolvedTemp -Recurse -Force }
}
