#!/bin/zsh
# Starts the cmdOmen agents in parallel with opencode-agentrouter (GPT-6.1 Sol via XingchiAPI).
# Usage:  zsh agent-tasks/run-agents.sh [round] [A|B|both]     e.g.  zsh agent-tasks/run-agents.sh 2
set -u
cd "${0:A:h:h}" || exit 1

MODEL=${CMDOMEN_AGENT_MODEL:-xingchiapi/gpt-6.1-sol}
ROUND=${1:-1}
WHICH=${2:-both}
case $ROUND in
  1) FILE_A=01-cli-fixes.md;   FILE_B=02-mac-app.md;     DONE_A=A-DONE.md;  DONE_B=B-DONE.md ;;
  2) FILE_A=03-round2-A.md;    FILE_B=04-round2-B.md;    DONE_A=A2-DONE.md; DONE_B=B2-DONE.md ;;
  *) print -u2 "Unknown round $ROUND"; exit 2 ;;
esac

mkdir -p scratchpad
# Keep agent logs out of git without touching .gitignore (Session B owns it).
grep -qx 'scratchpad/' .git/info/exclude 2>/dev/null || print 'scratchpad/' >> .git/info/exclude
touch agent-tasks/REQUESTS.md

if ! command -v opencode-agentrouter >/dev/null; then
  print -u2 'opencode-agentrouter not found in PATH'
  exit 1
fi

start_agent() {
  local name=$1 file=$2 done=$3 log=scratchpad/agent-$1-round$ROUND.log
  opencode-agentrouter run -m "$MODEL" \
    "You are Agent $name working in the cmdOmen-Terminal repository (round $ROUND). Read agent-tasks/00-shared.md, then agent-tasks/$file, and implement every item in $file, in order. Another agent is editing this repository at the same time: only touch the paths that 00-shared.md and $file give to Session $name, and commit only those paths. Check agent-tasks/REQUESTS.md now and then for requests addressed to you. Do not stop after the first item; keep going until the whole file is done. Finish only when npm test passes, then write your summary to agent-tasks/$done." \
    > "$log" 2>&1 &
  print "Agent $name (round $ROUND) started (pid $!) -> $log"
}

[[ $WHICH == (A|both) ]] && start_agent A $FILE_A $DONE_A
[[ $WHICH == (B|both) ]] && start_agent B $FILE_B $DONE_B

print 'Logs are in scratchpad/. Keep this window open until the agents finish.'
wait
print 'All agents finished.'
