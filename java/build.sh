#!/bin/sh
# Compiles the simulator and makes Tomasulo.jar (Java 17 or newer).
cd "$(dirname "$0")" && rm -rf out && javac -encoding UTF-8 -d out src/tomasulo/*.java src/tomasulo/gui/*.java && jar cfe Tomasulo.jar tomasulo.gui.Main -C out . && echo "Built Tomasulo.jar"
