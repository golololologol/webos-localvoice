#!/bin/sh
# TinyASR itself dispatches to the supported NEON, dotprod or i8mm kernels.
case $(uname -m) in
  aarch64|arm64) exec "$0-arm64" "$@" ;;
  armv7*|armv8*|arm)
    grep -qw neon /proc/cpuinfo || exit 2
    exec "$0-armv7" "$@"
    ;;
  *) exit 2 ;;
esac
