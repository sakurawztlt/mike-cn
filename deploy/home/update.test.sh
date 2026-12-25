#!/usr/bin/env bash
# Exercise the installed script's pre-fetch check without any real services.
set -euo pipefail
cd "$(dirname "$0")"
state=$(mktemp -d)
trap 'rm -rf "$state"' EXIT
export MIKE_DEPLOY_STATE="$state"
mkdir "$state/source.git"
touch "$state/source.git/HEAD"
printf 'current\n' > "$state/deployed"

flock() { :; }
git() {
  if [[ "$2" == rev-parse ]]; then printf 'current\n'; fi
}
date() { printf '%s\n' "$TEST_SECONDS"; }
ss() { printf 'users:(("cloudflared",pid=%s,fd=7))\n' "$TEST_LISTENER"; }
curl() {
  [[ "$*" == *'127.0.0.1:20241/ready' && "$TEST_HTTP" != timeout ]] || return 28
  printf '%s' "$TEST_HTTP"
}
systemctl() {
  case "$*" in
    'show mike-cn-tunnel.service -p MainPID --value') printf '%s\n' "$TEST_PROCESS" ;;
    'try-restart --no-block mike-cn-tunnel.service') echo restart >> "$MIKE_DEPLOY_STATE/actions" ;;
    *) echo unexpected >> "$MIKE_DEPLOY_STATE/actions"; return 1 ;;
  esac
}
export -f flock git date ss curl systemctl

check() {
  TEST_SECONDS=$1 TEST_PROCESS=$2 TEST_LISTENER=$3 TEST_HTTP=$4 bash update.sh
}
check 100 42 42 503
check 190 42 42 503
check 280 42 42 200
check 370 42 42 503
check 460 42 42 timeout
check 550 42 42 503
check 640 42 99 503
check 730 0 0 503
check 820 42 42 503
check 910 43 43 503
check 1000 43 43 503
check 1900 43 43 503
check 1990 43 43 503
[[ ! -e "$state/actions" ]]
check 2080 43 43 503
check 2170 43 43 503
check 2260 44 44 200
[[ "$(cat "$state/actions")" == restart && ! -e "$state/tunnel-unready" ]]
