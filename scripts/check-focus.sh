#!/bin/bash
# Runs every zen-agent verb against a running Zen and checks that none of them brings Zen to the front.
#   scripts/check-focus.sh [port]        port 2828 unless given
# Needs macOS and a built dist/. It opens one tab of its own (about:blank) and closes it at the end; no other tab is touched.
# A call counts only when another app is frontmost before it: if Zen is already in front, nothing can be seen and the call is skipped.
set -u
port="${1:-2828}"
here="$(cd "$(dirname "$0")/.." && pwd)"
cli=(node "$here/dist/zen-agent.js")
export ZEN_AGENT="focus-check" ZEN_AGENT_PORT="$port"
zen_pid="$(lsof -ti "tcp:$port" -sTCP:LISTEN 2>/dev/null | head -1)"
[ -n "$zen_pid" ] || { echo "nothing listens on port $port"; exit 2; }

front_pid() { lsappinfo info -only pid "$(lsappinfo front)" | sed 's/.*=//'; }
failed=0
skipped=0

# check <label> <zen-agent args...>: runs the call and compares the frontmost app before and after.
check() {
  local label="$1"; shift
  local before after status
  before="$(front_pid)"
  "${cli[@]}" "$@" >"$out" 2>&1
  status=$?
  after="$(front_pid)"
  if [ "$status" -ne 0 ]; then echo "FAIL  $label: zen-agent exited $status: $(tail -c 200 "$out")"; failed=$((failed + 1))
  elif [ "$before" = "$zen_pid" ]; then echo "skip  $label (Zen was already in front, nothing to see)"; skipped=$((skipped + 1))
  elif [ "$after" = "$zen_pid" ]; then echo "FAIL  $label: Zen came to the front"; failed=$((failed + 1))
  else echo "ok    $label"; fi
}

out="$(mktemp)"
trap 'rm -f "$out"' EXIT
check tabs tabs --mine
check open open about:blank --note "focus check"
tab="$(grep -o 'tabpanel-[0-9]*' "$out" | head -1)"
[ -n "$tab" ] || { echo "open gave no tab"; cat "$out"; exit 2; }
sleep 1
check run run "$tab" 'return document.readyState'
check shot shot "$tab" "$(mktemp -u).png"
check note note "$tab" "checking"
check wait wait "$tab" "checking"
check done done "$tab" "checking"
check take take "$tab"
check release release "$tab"
check take-again take "$tab"
check close close "$tab"
echo "failed: $failed, skipped: $skipped"
[ "$failed" -eq 0 ]
