# Tomasulo Simulator - Java only

This branch contains the Java Swing desktop application, Java tests and assembly examples. Simulator sources are unchanged from commit c9f3589. The React/TypeScript web app and npm tooling are excluded from this branch's files.

## Run on Windows

Install a JDK version 17 or newer, then double-click **run.bat**. The launcher builds Tomasulo.jar if it is missing and opens the Swing window. It finds JAVA_HOME, javac on PATH, user .jdks folders and common IDE runtimes without changing global Java settings.

This machine already has a suitable JDK. The JAR is built locally; generated JARs and Java runtimes are excluded from Git. If you optionally place a compatible Windows runtime in runtime/, the launcher will use it for an already-built JAR.

Choose the built-in official example and click Start, Next cycle or Run to end. Select Tomasulo or Regular pipeline before starting.

## Build and test

On Windows, double-click build.bat to rebuild after source changes, or test.bat to run the checks. From PowerShell:

```powershell
.\build.ps1
.\test.ps1
.\run.bat
```

The launcher does not rebuild an existing JAR automatically. Run build.bat after changing source. Test output is saved to docs/test-results.txt. The checks include 257 engine checks and 1,579 stored TypeScript trace comparisons; no Node.js installation is needed. Regenerating the stored reference scenarios requires the original web project.

On Linux/macOS with JDK 17+:

```sh
sh build.sh
sh test.sh
java -jar Tomasulo.jar
```

## Files

- src/: simulator engines, parser, memory, cache, predictor and Swing UI.
- test/: Java test runner and stored comparison scenarios.
- examples/: assembly programs.
- tools/: JDK detection used by the Windows scripts.
- docs/REPORT.md: Java implementation overview.
- docs/SOURCE_MANIFEST.sha256: hashes of unchanged source, test and example files.
- GROUP_INFO.txt: original team template; fill in actual team details.

## Known limitation

The unchanged simulator has a previously confirmed validation issue: cache block size 0 can cause a divide-by-zero exception. Use a valid power-of-two block size such as 16. This branch reorganizes and packages the Java implementation; it does not fix simulator logic.
