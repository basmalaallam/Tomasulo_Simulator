#!/bin/sh
# Runs all Java tests.
cd "$(dirname "$0")" && rm -rf out-test && javac -encoding UTF-8 -d out-test src/tomasulo/*.java test/tomasulo/*.java && java -cp out-test tomasulo.RunTests test/scenarios.txt
