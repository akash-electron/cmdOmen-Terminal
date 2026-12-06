# Only the private session keeps the bootstrap directory through zshrc lookup.
unset HISTFILE
SAVEHIST=0
_cmdomen_restore_zdotdir
HISTSIZE=2000
unsetopt SHARE_HISTORY APPEND_HISTORY INC_APPEND_HISTORY INC_APPEND_HISTORY_TIME
if (( ${+NO_COLOR} )); then
  PROMPT='omen %1~ %# '
elif (( _cmdomen_tui )); then
  PROMPT='%F{122}omen%f %1~ %# '
else
  PROMPT='%F{magenta}omen%f %1~ %# '
fi
