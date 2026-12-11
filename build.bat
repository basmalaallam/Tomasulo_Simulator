@echo off
setlocal
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0build.ps1"
set "javaBuildExit=%errorlevel%"
if not "%javaBuildExit%"=="0" pause
exit /b %javaBuildExit%
