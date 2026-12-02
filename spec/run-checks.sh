#!/bin/bash
# Runs every check one at a time, at background priority, each bounded in time. Logs go to logs/.
cd "$(dirname "$0")"
Q="npx -y @informalsystems/quint@0.35.0"
A="--apalache-version=0.61.0"   # Apalache 0.62+ needs Java 21; 0.61.0 runs on Java 17
export JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:--Xmx4g -XX:ActiveProcessorCount=3}"   # Apalache and TLC: 4 GB, 3 cores
mkdir -p logs
tlc() { # main invariant seconds
  taskpolicy -b timeout "$3" $Q verify timers.qnt --backend=tlc $A --main="$1" --invariant="$2" > "logs/tlc-$1-$2.log" 2>&1
  echo "exit $?" >> "logs/tlc-$1-$2.log"; }
apa() { # main invariant steps
  taskpolicy -b timeout 590 $Q verify timers.qnt $A --main="$1" --invariant="$2" --max-steps="$3" --out-itf="logs/apalache-$1-$2-d$3.itf.json" > "logs/apalache-$1-$2-d$3.log" 2>&1
  echo "exit $?" >> "logs/apalache-$1-$2-d$3.log"; }
sim() { # main invariant samples steps
  taskpolicy -b timeout 590 $Q run timers.qnt --main="$1" --invariant="$2" --max-samples="$3" --max-steps="$4" --seed=7 --out-itf="logs/sim-$1-$2.itf.json" > "logs/sim-$1-$2.log" 2>&1
  echo "exit $?" >> "logs/sim-$1-$2.log"; }
for job in "$@"; do eval "$job"; echo "done: $job"; done
