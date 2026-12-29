#!/bin/sh
# Runs the extension's tests under strace and fails if the kernel saw any internet socket.
# Linux only. Needs strace: sudo apt-get install -y strace
set -eu
cd "$(dirname "$0")/.."
log=$(mktemp)
trap 'rm -f "$log"' EXIT

trace() { strace -f -qq -e trace=socket,connect,sendto,sendmsg -o "$log" "$@"; }

# Control: prove the trace notices a real attempt, so an empty result means something.
trace node -e "fetch('http://127.0.0.1:65000').catch(() => {})"
grep -q 'AF_INET' "$log" || { echo 'Control failed: strace did not see a deliberate request.'; exit 2; }
echo 'Control: a deliberate request was detected.'

trace node --test test/core.test.js test/extension.test.js
if grep 'AF_INET' "$log"; then echo 'FAIL: internet socket used.'; exit 1; fi
echo 'PASS: no internet sockets were opened while every extension test ran.'
