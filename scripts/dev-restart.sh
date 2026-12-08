#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
python3 scripts/build.py
python3 scripts/launch.py
