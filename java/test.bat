@echo off
rem Compiles everything and runs all Java tests (engine checks + comparison with the TypeScript version).
cd /d "%~dp0"
if exist out-test rmdir /s /q out-test
javac -encoding UTF-8 -d out-test src\tomasulo\*.java test\tomasulo\*.java || exit /b 1
java -cp out-test tomasulo.RunTests test\scenarios.txt
