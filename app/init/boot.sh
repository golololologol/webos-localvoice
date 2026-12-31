#!/bin/sh
# Run at boot through /var/lib/webosbrew/init.d. The early hook is tried before the privacy app;
# the later hook can start us if the policy or another service was not ready. Neither holds up
# the other init.d scripts.
HERE=$(cd "$(dirname "$(realpath "$0")")" && pwd)
case "${0##*/}" in
    39-localvoice) mode=boot-early ;;
    *) mode=boot-late ;;
esac
sh "$HERE/ctl.sh" "$mode" </dev/null >/dev/null 2>&1 &
exit 0
