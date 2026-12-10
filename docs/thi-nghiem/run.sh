#!/usr/bin/env bash
set -euo pipefail

MODE="${1:-stack}"
OUT="${2:-docs/thi-nghiem/results.json}"

node docs/thi-nghiem/run-experiments.mjs --mode "$MODE" --out "$OUT"
