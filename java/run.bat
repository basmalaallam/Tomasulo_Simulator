@echo off
rem Builds (if needed) and starts the simulator window.
cd /d "%~dp0"
if not exist Tomasulo.jar call build.bat || exit /b 1
java -jar Tomasulo.jar
