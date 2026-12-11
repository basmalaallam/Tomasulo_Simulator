function Get-JavaBuildHome {
    $javaHomes = [System.Collections.Generic.List[string]]::new()
    if ($env:JAVA_HOME) { $javaHomes.Add($env:JAVA_HOME) }
    $javaCompiler = Get-Command javac.exe -ErrorAction SilentlyContinue
    if ($javaCompiler) { $javaHomes.Add((Split-Path (Split-Path $javaCompiler.Source -Parent) -Parent)) }
    foreach ($javaParent in @((Join-Path $env:USERPROFILE '.jdks'), (Join-Path $env:ProgramFiles 'Java'), (Join-Path $env:ProgramFiles 'Eclipse Adoptium'))) {
        if (Test-Path -LiteralPath $javaParent) {
            foreach ($javaDirectory in (Get-ChildItem -LiteralPath $javaParent -Directory | Sort-Object Name -Descending)) {
                $javaHomes.Add($javaDirectory.FullName)
            }
        }
    }
    foreach ($javaIde in @('IntelliJ IDEA Ultimate','CLion','PyCharm')) {
        $javaHomes.Add((Join-Path $env:LOCALAPPDATA "Programs\$javaIde\jbr"))
    }
    foreach ($javaHomeCandidate in ($javaHomes | Select-Object -Unique)) {
        $javaCompilerPath = Join-Path $javaHomeCandidate 'bin\javac.exe'
        $javaJarPath = Join-Path $javaHomeCandidate 'bin\jar.exe'
        if ((Test-Path -LiteralPath $javaCompilerPath) -and (Test-Path -LiteralPath $javaJarPath)) {
            $javaVersionText = (& $javaCompilerPath -version 2>&1 | Out-String)
            if ($LASTEXITCODE -eq 0 -and $javaVersionText -match 'javac\s+(\d+)' -and [int]$Matches[1] -ge 17) {
                return $javaHomeCandidate
            }
        }
    }
    throw 'Building/testing requires JDK 17 or newer. Set JAVA_HOME to its folder. Running the included JAR does not require a JDK.'
}
