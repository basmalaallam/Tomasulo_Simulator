@echo off
setlocal
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0test.ps1"
set "javaTestExit=%errorlevel%"
pause
exit /b %javaTestExit%
