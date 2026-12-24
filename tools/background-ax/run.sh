#!/bin/sh
set -eu
cd "$(dirname "$0")"
build=$(mktemp -d)
trap 'rm -f "$build/probe"; rmdir "$build"' EXIT
swiftc main.swift -o "$build/probe"
sw_vers
uname -m
for scenario in cooperative activate stop unknown; do
  "$build/probe" --run "$scenario"
done
