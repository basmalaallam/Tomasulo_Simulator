@echo off
rem Compiles the simulator and makes Tomasulo.jar (needs Java 17 or newer: javac and java).
cd /d "%~dp0"
if exist out rmdir /s /q out
javac -encoding UTF-8 -d out src\tomasulo\*.java src\tomasulo\gui\*.java || exit /b 1
jar cfe Tomasulo.jar tomasulo.gui.Main -C out . || exit /b 1
echo Built Tomasulo.jar
