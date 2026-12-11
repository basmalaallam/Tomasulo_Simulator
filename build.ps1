$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'tools\Find-Jdk.ps1')
$javaBuildHome = Get-JavaBuildHome
$javaBuildTemp = Join-Path $PSScriptRoot ('.build-' + [guid]::NewGuid().ToString('N'))
$javaClasses = Join-Path $javaBuildTemp 'classes'
New-Item -ItemType Directory -Path $javaClasses | Out-Null
try {
    $javaSourceFiles = @(Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'src') -Recurse -Filter '*.java' -File | ForEach-Object { $_.FullName })
    & (Join-Path $javaBuildHome 'bin\javac.exe') --release 17 -encoding UTF-8 -d $javaClasses @javaSourceFiles
    if ($LASTEXITCODE -ne 0) { throw 'Java compilation failed. The previous JAR was kept.' }
    $javaTemporaryJar = Join-Path $javaBuildTemp 'Tomasulo.jar'
    & (Join-Path $javaBuildHome 'bin\jar.exe') --create --file $javaTemporaryJar --main-class tomasulo.gui.Main -C $javaClasses .
    if ($LASTEXITCODE -ne 0) { throw 'JAR creation failed. The previous JAR was kept.' }
    Move-Item -LiteralPath $javaTemporaryJar -Destination (Join-Path $PSScriptRoot 'Tomasulo.jar') -Force
    Write-Host "Built $PSScriptRoot\Tomasulo.jar (Java 17-compatible bytecode)."
} finally {
    $javaAllowedRoot = [IO.Path]::GetFullPath($PSScriptRoot) + [IO.Path]::DirectorySeparatorChar
    $javaResolvedTemp = [IO.Path]::GetFullPath($javaBuildTemp)
    if (-not $javaResolvedTemp.StartsWith($javaAllowedRoot, [StringComparison]::OrdinalIgnoreCase) -or -not ([IO.Path]::GetFileName($javaResolvedTemp)).StartsWith('.build-')) {
        throw 'Refusing to clean an unexpected build directory.'
    }
    if (Test-Path -LiteralPath $javaResolvedTemp) { Remove-Item -LiteralPath $javaResolvedTemp -Recurse -Force }
}
