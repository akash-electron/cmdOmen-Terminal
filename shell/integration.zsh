autoload -Uz is-at-least add-zsh-hook add-zle-hook-widget

if ! is-at-least 5.9; then
  builtin print -ru2 -- 'CmdOmen: zsh 5.9 or later is needed for suggestions and live stats.'
  return 0
fi

zmodload zsh/zle || return 0
zmodload zsh/datetime

typeset -g _cmdomen_project='' _cmdomen_head='' _cmdomen_ghost='' _cmdomen_dismissed=''
typeset -g _cmdomen_status='' _cmdomen_branch='' _cmdomen_base_prompt=${RPROMPT-} _cmdomen_rendered_prompt=${RPROMPT-}
typeset -g _cmdomen_reported_branch='' _cmdomen_reported_hint='' _cmdomen_reported_directory=''
typeset -gA _cmdomen_pastes=() _cmdomen_paste_starts=() _cmdomen_paste_counts=()
typeset -g _cmdomen_paste_buffer=''
typeset -gi _cmdomen_reported_paste=0
typeset -gi _cmdomen_watching=0 _cmdomen_owns_ghost=0
typeset -ga _cmdomen_recent=() _cmdomen_here=()
typeset -gA _cmdomen_project_recent=()
typeset -g _cmdomen_command_started='' _cmdomen_ai_original=''
typeset -gi _cmdomen_ai_fd=-1 _cmdomen_ai_pid=0

_cmdomen_cwd_changed() {
  emulate -L zsh
  if (( _cmdomen_tui )); then _cmdomen_report_cwd; fi
  _cmdomen_project='' _cmdomen_head=''
  _cmdomen_here=()
  (( $+commands[git] )) || return 0
  local result
  local -a paths
  result=$(GIT_OPTIONAL_LOCKS=0 command git -C "$PWD" rev-parse --show-toplevel --absolute-git-dir 2>/dev/null) || return 0
  paths=( "${(@f)result}" )
  (( $#paths == 2 )) || return 0
  _cmdomen_project=$paths[1]
  _cmdomen_head=$paths[2]/HEAD
  if (( ${+_cmdomen_project_recent[$_cmdomen_project]} )); then
    _cmdomen_here=( "${(@f)_cmdomen_project_recent[$_cmdomen_project]}" )
  fi
  return 0
}

_cmdomen_eligible() {
  [[ -n $1 && ${#1} -le 2048 && $1 != ' '* && $1 != *[[:cntrl:]]* ]]
}

_cmdomen_seed_history() {
  emulate -L zsh
  zmodload -F zsh/parameter p:history || return 0
  local entry
  local -i event=HISTCMD-1 floor=$(( HISTCMD > 2001 ? HISTCMD - 2000 : 1 ))
  for (( ; event >= floor; --event )); do
    entry=${history[$event]-}
    if _cmdomen_eligible "$entry"; then
      _cmdomen_recent+=( "$entry" )
    fi
  done
  return 0
}

_cmdomen_on_history() {
  emulate -L zsh
  local entry=${1%$'\n'}
  _cmdomen_eligible "$entry" || return 0
  if [[ -n ${HISTORY_IGNORE-} && $entry == ${~HISTORY_IGNORE} ]]; then
    return 0
  fi
  if [[ ${_cmdomen_recent[1]-} != "$entry" ]]; then
    if (( $#_cmdomen_recent >= 2000 )); then _cmdomen_recent[-1]=(); fi
    _cmdomen_recent=( "$entry" "${_cmdomen_recent[@]}" )
  fi
  if [[ -n $_cmdomen_project && ${_cmdomen_here[1]-} != "$entry" ]]; then
    if (( $#_cmdomen_here >= 96 )); then _cmdomen_here[-1]=(); fi
    _cmdomen_here=( "$entry" "${_cmdomen_here[@]}" )
    _cmdomen_project_recent[$_cmdomen_project]=${(F)_cmdomen_here}
  fi
  return 0
}

_cmdomen_clear_ghost() {
  if (( _cmdomen_owns_ghost )); then
    if [[ $POSTDISPLAY == "$_cmdomen_ghost" ]]; then
      POSTDISPLAY=''
    fi
    region_highlight=( "${(@)region_highlight:#* memo=cmdomen}" )
  fi
  _cmdomen_owns_ghost=0 _cmdomen_ghost=''
}

_cmdomen_hint() {
  if (( _cmdomen_tui )) && [[ $1 != "$_cmdomen_reported_hint" ]]; then
    builtin printf '\e]6977;hint=%s\e\\' "$1"
    _cmdomen_reported_hint=$1
  fi
}

_cmdomen_redraw() {
  emulate -L zsh
  _cmdomen_clear_ghost
  if (( _cmdomen_ai_fd >= 0 )); then
    _cmdomen_ai_pending_display
    return 0
  fi
  if (( ${#_cmdomen_pastes} )); then
    _cmdomen_hint ''
    return 0
  fi
  if [[ $BUFFER != "$_cmdomen_dismissed" ]]; then _cmdomen_dismissed=''; fi
  if [[ $CONTEXT != start || ( $KEYMAP != main && $KEYMAP != emacs && $KEYMAP != viins ) ||
        $ZLE_STATE == *isearch* || -n $POSTDISPLAY || -n $_cmdomen_dismissed ]] ||
       (( CURSOR != ${#BUFFER} || ${#BUFFER} > 512 )) || ! _cmdomen_eligible "$BUFFER"; then
    _cmdomen_hint ''
    return 0
  fi
  if [[ $BUFFER != "$_cmdomen_choice_buffer" ]]; then _cmdomen_find_choices; fi
  local -i index=$_cmdomen_choice_index
  local candidate=${_cmdomen_choices[$index]-}
  if [[ -z $candidate ]]; then _cmdomen_hint ''; return 0; fi

  local style=fg=8
  if (( ${+NO_COLOR} )); then style=underline
  elif (( _cmdomen_tui )); then style=fg=109
  fi
  _cmdomen_ghost=${candidate:${#BUFFER}}
  _cmdomen_owns_ghost=1
  POSTDISPLAY=$_cmdomen_ghost
  region_highlight+=( "$CURSOR $(( CURSOR + ${#_cmdomen_ghost} )) ${CMDOMEN_SUGGEST_STYLE:-$style} memo=cmdomen" )
  _cmdomen_hint "$_cmdomen_sources[$index]|$index|$#_cmdomen_choices|$_cmdomen_details[$index]"
  return 0
}

_cmdomen_accept_or_forward() {
  _cmdomen_sync_pastes
  if _cmdomen_step_paste 1; then
    return 0
  elif (( _cmdomen_owns_ghost && CURSOR == ${#BUFFER} )) && [[ $POSTDISPLAY == "$_cmdomen_ghost" ]]; then
    BUFFER+=$_cmdomen_ghost
    CURSOR=${#BUFFER}
    _cmdomen_dismissed=$BUFFER
    _cmdomen_clear_ghost
  else
    zle .forward-char
  fi
}

_cmdomen_next_suggestion() {
  local -i count=$#_cmdomen_choices
  if (( _cmdomen_owns_ghost && count > 1 )) && [[ $BUFFER == "$_cmdomen_choice_buffer" ]]; then
    _cmdomen_choice_index=$(( _cmdomen_choice_index % count + 1 ))
  fi
  return 0
}

_cmdomen_dismiss() {
  _cmdomen_sync_pastes
  if (( ${#_cmdomen_pastes} )); then
    _cmdomen_clear_paste
  elif (( _cmdomen_owns_ghost )); then
    _cmdomen_dismissed=$BUFFER
    _cmdomen_clear_ghost
  else
    zle .send-break
  fi
}

_cmdomen_report_paste() {
  local -i count=0 value
  for value in "${(@v)_cmdomen_paste_counts}"; do (( count += value )); done
  if (( count != _cmdomen_reported_paste )); then
    if (( count )); then builtin printf '\e]6977;paste=on|%d\e\\' "$count"
    else builtin printf '\e]6977;paste=off\e\\'
    fi
    _cmdomen_reported_paste=$count
  fi
}

_cmdomen_remove_span() {
  local -i start=$1 end=$2 length=$(( $2 - $1 )) cursor=$CURSOR
  local token
  BUFFER="${BUFFER:0:$start}${BUFFER:$end}"
  if (( cursor >= end )); then CURSOR=$(( cursor - length ))
  elif (( cursor > start )); then CURSOR=$start
  else CURSOR=$cursor
  fi
  if (( ${3:-0} )); then
    for token in "${(@k)_cmdomen_paste_starts}"; do
      if (( _cmdomen_paste_starts[$token] >= end )); then
        (( _cmdomen_paste_starts[$token] -= length ))
      fi
    done
  fi
  return 0
}

_cmdomen_delete_range() {
  _cmdomen_sync_pastes
  local token
  local -i start=$1 end=$2 chip_start chip_end
  (( end > start )) || return 0
  for token in "${(@k)_cmdomen_pastes}"; do
    chip_start=$_cmdomen_paste_starts[$token]
    chip_end=$(( chip_start + ${#token} ))
    if (( start < chip_end && end > chip_start )); then
      (( chip_start < start )) && start=$chip_start
      (( chip_end > end )) && end=$chip_end
      unset "_cmdomen_pastes[$token]" "_cmdomen_paste_starts[$token]" "_cmdomen_paste_counts[$token]"
    fi
  done
  _cmdomen_remove_span "$start" "$end" 1
  _cmdomen_paste_buffer=$BUFFER
  _cmdomen_report_paste
  return 0
}

# Reconcile even edits made by user/plugin widgets. A diff identifies which
# original chip characters survived, so a broken chip loses all its remnants
# without deleting newly typed text or reviving the hidden paste.
_cmdomen_sync_pastes() {
  emulate -L zsh
  local old=$_cmdomen_paste_buffer token span
  local -i prefix=0 suffix=0 old_end delta start end left_end right_start discarded=0
  local -a remove=()
  if (( ${#_cmdomen_pastes} )) && [[ $BUFFER != "$old" ]]; then
    while (( prefix < ${#old} && prefix < ${#BUFFER} )) &&
          [[ ${old[prefix+1]} == "${BUFFER[prefix+1]}" ]]; do (( ++prefix )); done
    while (( suffix < ${#old} - prefix && suffix < ${#BUFFER} - prefix )) &&
          [[ ${old[${#old}-suffix]} == "${BUFFER[${#BUFFER}-suffix]}" ]]; do (( ++suffix )); done
    old_end=$(( ${#old} - suffix ))
    delta=$(( ${#BUFFER} - ${#old} ))
    for token in "${(@k)_cmdomen_pastes}"; do
      start=$_cmdomen_paste_starts[$token]
      end=$(( start + ${#token} ))
      if (( end <= prefix )); then
        continue
      elif (( start >= old_end )); then
        (( _cmdomen_paste_starts[$token] += delta ))
      else
        (( prefix > start || old_end < end || old_end + delta > prefix )) && discarded=1
        left_end=$(( prefix < end ? prefix : end ))
        right_start=$(( old_end > start ? old_end : start ))
        (( left_end > start )) && remove+=( "$start:$left_end" )
        (( right_start < end )) && remove+=( "$(( right_start + delta )):$(( end + delta ))" )
        unset "_cmdomen_pastes[$token]" "_cmdomen_paste_starts[$token]" "_cmdomen_paste_counts[$token]"
      fi
    done
    for span in "${(@On)remove}"; do
      _cmdomen_remove_span "${span%%:*}" "${span#*:}" 1
    done
    (( discarded )) && zle -M 'Paste discarded'
  fi
  _cmdomen_paste_buffer=$BUFFER
  _cmdomen_report_paste
  return 0
}

_cmdomen_paste_redraw() {
  _cmdomen_sync_pastes
  region_highlight=( "${(@)region_highlight:#* memo=cmdomen-paste}" )
  local token style=fg=183,bg=54,bold
  local -i start
  (( ${+NO_COLOR} )) && style=underline
  for token in "${(@k)_cmdomen_pastes}"; do
    start=$_cmdomen_paste_starts[$token]
    region_highlight+=( "$start $(( start + ${#token} )) $style memo=cmdomen-paste" )
  done
  return 0
}

_cmdomen_clear_paste() {
  _cmdomen_sync_pastes
  local token span
  local -a remove=()
  for token in "${(@k)_cmdomen_pastes}"; do
    remove+=( "$_cmdomen_paste_starts[$token]:$(( _cmdomen_paste_starts[$token] + ${#token} ))" )
  done
  _cmdomen_pastes=() _cmdomen_paste_starts=() _cmdomen_paste_counts=()
  for span in "${(@On)remove}"; do _cmdomen_remove_span "${span%%:*}" "${span#*:}"; done
  _cmdomen_paste_buffer=$BUFFER
  region_highlight=( "${(@)region_highlight:#* memo=cmdomen-paste}" )
  _cmdomen_report_paste
  return 0
}

_cmdomen_step_paste() {
  local token
  local -i start end
  for token in "${(@k)_cmdomen_pastes}"; do
    start=$_cmdomen_paste_starts[$token]
    end=$(( start + ${#token} ))
    if (( $1 < 0 && CURSOR > start && CURSOR <= end )); then CURSOR=$start; return 0
    elif (( $1 > 0 && CURSOR >= start && CURSOR < end )); then CURSOR=$end; return 0
    fi
  done
  return 1
}

_cmdomen_backward_char() {
  _cmdomen_sync_pastes
  _cmdomen_step_paste -1 || zle .backward-char
}

_cmdomen_forward_char() {
  _cmdomen_sync_pastes
  _cmdomen_step_paste 1 || zle forward-char
}

_cmdomen_backward_delete() {
  _cmdomen_sync_pastes
  local token
  for token in "${(@k)_cmdomen_pastes}"; do
    if (( CURSOR == _cmdomen_paste_starts[$token] + ${#token} )); then
      _cmdomen_delete_range "$_cmdomen_paste_starts[$token]" "$CURSOR"
      return 0
    fi
  done
  zle .backward-delete-char
  _cmdomen_sync_pastes
}

_cmdomen_forward_delete() {
  _cmdomen_sync_pastes
  local token
  for token in "${(@k)_cmdomen_pastes}"; do
    if (( CURSOR == _cmdomen_paste_starts[$token] )); then
      _cmdomen_delete_range "$CURSOR" "$(( CURSOR + ${#token} ))"
      return 0
    fi
  done
  zle .delete-char-or-list
  _cmdomen_sync_pastes
}

_cmdomen_edit_widget() {
  local widget=$WIDGET original="_cmdomen_original_$WIDGET" before
  local -i before_cursor removed start end
  _cmdomen_sync_pastes
  before=$BUFFER before_cursor=$CURSOR
  zle "$original" -- "$@"
  removed=$(( ${#before} - ${#BUFFER} ))
  if (( ${#_cmdomen_pastes} && removed > 0 )); then
    case $widget in
      backward-kill-word|backward-kill-line) end=$before_cursor; start=$(( end - removed )) ;;
      kill-word|kill-line) start=$before_cursor; end=$(( start + removed )) ;;
      kill-whole-line) start=$CURSOR; end=$(( start + removed )) ;;
      *) start=-1 ;;
    esac
    # Identical chip label prefixes make a generic diff ambiguous. For native
    # kills, preserve the exact deleted range and the identities of neighbours.
    if (( start >= 0 )) && [[ $BUFFER == "${before:0:$start}${before:$end}" ]]; then
      BUFFER=$before CURSOR=$before_cursor
      _cmdomen_delete_range "$start" "$end"
      return 0
    fi
  fi
  _cmdomen_sync_pastes
}

_cmdomen_read_paste() {
  emulate -L zsh
  unsetopt multibyte
  # The native reader converts each CR to LF before returning its text, losing
  # the distinction between CRLF and an intentional blank line in --plain.
  # Read the available bytes in batches; read -k also preserves ZLE's typeahead.
  local chunk='' part
  local -i count
  local -a chunks=()
  while true; do
    count=$(( KEYS_QUEUED_COUNT + PENDING ))
    (( count < 1 )) && count=1
    (( count > 4096 )) && count=4096
    IFS= builtin read -rsk "$count" part || return 1
    chunk+=$part
    if [[ $chunk == *$'\e[201~'* ]]; then
      REPLY="${(j::)chunks}${chunk%%$'\e[201~'*}"
      REPLY2=${chunk#*$'\e[201~'}
      return 0
    fi
    if (( ${#chunk} >= 4096 )); then
      chunks+=( "${chunk[1,-6]}" )
      chunk=${chunk[-5,-1]}
    fi
  done
}

_cmdomen_bracketed_paste() {
  if [[ $CONTEXT != start ]]; then zle .bracketed-paste; return; fi
  _cmdomen_read_paste || return 0
  local pasted=$REPLY
  [[ -n $REPLY2 ]] && zle -U "$REPLY2"
  pasted=${pasted//$'\r\n'/$'\n'}
  pasted=${pasted//$'\r'/$'\n'}
  _cmdomen_sync_pastes
  if [[ $pasted != *$'\n'* || ${CMDOMEN_PASTE_REVIEW-} == 0 ]]; then
    CUTBUFFER=$pasted
    LBUFFER+=$pasted
    _cmdomen_sync_pastes
    return 0
  fi

  local breaks=${pasted//[^$'\n']/}
  local -i count=${#breaks}
  [[ $pasted != *$'\n' ]] && (( ++count ))
  local unit=lines token base
  local -i number=1 start
  (( count == 1 )) && unit=line
  base="[$count $unit pasted]"
  token=$base
  while [[ $BUFFER == *"$token"* ]] || (( ${+_cmdomen_pastes[$token]} )); do
    (( ++number ))
    token="$base #$number"
  done
  LBUFFER+=$token
  _cmdomen_sync_pastes
  start=$(( CURSOR - ${#token} ))
  _cmdomen_pastes[$token]=$pasted
  _cmdomen_paste_starts[$token]=$start
  _cmdomen_paste_counts[$token]=$count
  _cmdomen_paste_buffer=$BUFFER
  _cmdomen_report_paste
  return 0
}

_cmdomen_review_or_accept() {
  _cmdomen_sync_pastes
  if (( _cmdomen_ai_fd >= 0 )); then
    return 0
  elif (( ${#_cmdomen_pastes} )); then
    local token entry
    local -i start end
    local -a ordered=()
    for token in "${(@k)_cmdomen_pastes}"; do ordered+=( "$_cmdomen_paste_starts[$token]:$token" ); done
    for entry in "${(@On)ordered}"; do
      token=${entry#*:}
      start=$_cmdomen_paste_starts[$token]
      end=$(( start + ${#token} ))
      BUFFER="${BUFFER:0:$start}${_cmdomen_pastes[$token]}${BUFFER:$end}"
    done
    _cmdomen_pastes=() _cmdomen_paste_starts=() _cmdomen_paste_counts=()
    _cmdomen_paste_buffer=$BUFFER
    CURSOR=${#BUFFER}
    _cmdomen_report_paste
  elif [[ $CONTEXT == start && $BUFFER == '# '* && $BUFFER != *$'\n'* ]]; then
    _cmdomen_ask_command
  else
    zle _cmdomen_original_accept -- "$@"
  fi
}

# The app draws an animated loader after the request itself; --plain shows text.
_cmdomen_ai_pending_display() {
  if (( _cmdomen_tui )); then POSTDISPLAY=''
  else POSTDISPLAY=' ✻ Electronning…  (Ctrl+C to stop)'
  fi
}

_cmdomen_close_ai() {
  if (( _cmdomen_ai_fd >= 0 )); then
    zle -F "$_cmdomen_ai_fd"
    exec {_cmdomen_ai_fd}<&-
    _cmdomen_ai_fd=-1
    (( _cmdomen_tui )) && builtin printf '\e]6977;ai=done\e\\'
  fi
  POSTDISPLAY=''
}

_cmdomen_ai_read() {
  local answer=''
  if [[ -z ${2-} ]] && IFS= builtin read -r -u "$1" answer &&
     [[ -n $answer && $answer != 'CmdOmen: '* && $answer != *[[:cntrl:]]* && ${#answer} -le 8192 ]]; then
    _cmdomen_close_ai
    BUFFER=$answer
    CURSOR=${#BUFFER}
    _cmdomen_dismissed=$BUFFER
  else
    _cmdomen_close_ai
    BUFFER=$_cmdomen_ai_original
    CURSOR=${#BUFFER}
    answer=${answer//[[:cntrl:]]/ }
    zle -M "${answer:-AI did not return a command. Run cmdOmen ai setup.}"
  fi
  _cmdomen_ai_pid=0
  zle -R
}

_cmdomen_ask_command() {
  _cmdomen_clear_ghost
  _cmdomen_ai_original=$BUFFER
  if [[ -z ${CMDOMEN_NODE-} || -z ${CMDOMEN_CLI-} ]]; then
    zle -M 'AI helper is unavailable. Restart CmdOmen.'
    return 0
  fi
  local request=${BUFFER[3,-1]} encoded
  if (( _cmdomen_tui )); then
    encoded=$(builtin print -rn -- "$request" | command base64 | command tr -d '\r\n')
    builtin printf '\e]6977;ai=%s\e\\' "$encoded"
  fi
  # zsh leaves $! at zero for `exec {fd}< <(...)`. Read the subshell's PID
  # before it execs Node so Ctrl+C can cancel that exact helper in --plain too.
  exec {_cmdomen_ai_fd}< <(
    zmodload zsh/system
    builtin print -r -- "$sysparams[pid]"
    exec "$CMDOMEN_NODE" "$CMDOMEN_CLI" ai --command -- "$request" 2>&1
  )
  IFS= builtin read -r -u "$_cmdomen_ai_fd" _cmdomen_ai_pid
  zle -F -w "$_cmdomen_ai_fd" _cmdomen_ai_read
  _cmdomen_ai_pending_display
  zle -R
}

_cmdomen_interrupt() {
  if (( _cmdomen_ai_fd >= 0 )); then
    (( _cmdomen_ai_pid > 0 )) && kill -TERM "$_cmdomen_ai_pid" 2>/dev/null
    _cmdomen_close_ai
    _cmdomen_ai_pid=0
    BUFFER=$_cmdomen_ai_original
    CURSOR=${#BUFFER}
    zle -M 'AI request cancelled'
  else
    zle .send-break
  fi
}

# zsh handles the terminal's interrupt character as SIGINT before key bindings.
# Preserve an existing user trap and enter a widget to safely change BUFFER.
if (( $+functions[TRAPINT] )); then
  functions[_cmdomen_original_trapint]=$functions[TRAPINT]
fi
TRAPINT() {
  if (( _cmdomen_ai_fd >= 0 )); then
    zle _cmdomen_interrupt
    return 0
  fi
  if (( $+functions[_cmdomen_original_trapint] )); then
    _cmdomen_original_trapint "$@"
  else
    return $(( 128 + $1 ))
  fi
}

_cmdomen_before_command() {
  (( _cmdomen_tui )) || return 0
  local encoded
  encoded=$(builtin print -rn -- "$1" | command base64 | command tr -d '\r\n')
  builtin printf '\e]6977;cmd=%s\e\\' "$encoded"
  _cmdomen_command_started=$EPOCHREALTIME
}

_cmdomen_keep_session() {
  if [[ $CONTEXT == start && -z $BUFFER ]]; then
    zle -M 'Type exit to close this tab, or choose Exit CmdOmen in the command palette.'
  else
    _cmdomen_forward_delete
  fi
}

_cmdomen_clear_output() {
  builtin printf '\e[3J\e]6977;clear=output\e\\'
  zle .clear-screen
}

_cmdomen_input_start() { CURSOR=0; }
_cmdomen_input_end() { CURSOR=${#BUFFER}; }
_cmdomen_delete_before() { _cmdomen_delete_range 0 "$CURSOR"; }
_cmdomen_delete_after() { _cmdomen_delete_range "$CURSOR" "${#BUFFER}"; }
_cmdomen_insert_newline() { _cmdomen_sync_pastes; LBUFFER+=$'\n'; _cmdomen_sync_pastes; }

# Prompt escapes are not cells. Strip nonprinting groups before expansion, then
# strip the terminal escapes produced by %F/%K and other prompt attributes.
_cmdomen_prompt_text() {
  emulate -L zsh
  setopt extendedglob
  local prompt=$1
  prompt=${prompt//\%\{([^\%]|\%[^\}])#\%\}/}
  prompt=${(%%)prompt}
  prompt=${prompt//$'\e'\[[0-\?]#[\ -\/]#[@-~]/}
  REPLY=$prompt
}

# Return a zero-based BUFFER offset for a prompt-relative screen cell. Keeping
# this independent of ZLE makes wrapping and wide glyphs testable without a UI.
_cmdomen_input_offset() {
  emulate -L zsh
  local text=$1 prompt=$2 char
  local -i columns=$3 target_row=$4 target_col=$5 row=0 col=0 index width
  (( columns > 0 )) || columns=1
  (( target_row < 0 )) && target_row=0
  (( target_col < 0 )) && target_col=0
  (( target_col >= columns )) && target_col=$(( columns - 1 ))
  for char in "${(@s::)prompt}"; do
    if [[ $char == $'\n' ]]; then (( ++row )); col=0; continue; fi
    width=${(m)#char}
    [[ $char == $'\t' ]] && width=$(( 8 - col % 8 ))
    if (( col + width > columns )); then (( ++row )); col=0; fi
    (( col += width, row += col / columns, col %= columns ))
  done
  REPLY=0
  for (( index=0; index < ${#text}; ++index )); do
    char=${text[index+1]}
    if [[ $char == $'\n' ]]; then
      if (( target_row <= row )); then REPLY=$index; return 0; fi
      (( ++row )); col=0
      continue
    fi
    width=${(m)#char}
    [[ $char == $'\t' ]] && width=$(( 8 - col % 8 ))
    if (( col + width > columns )); then
      if (( target_row <= row )); then REPLY=$index; return 0; fi
      (( ++row )); col=0
    fi
    if (( target_row < row || (target_row == row && target_col < col + width) )); then
      REPLY=$index
      return 0
    fi
    (( col += width, row += col / columns, col %= columns ))
  done
  REPLY=${#text}
}

_cmdomen_click_input() {
  emulate -L zsh
  [[ $CONTEXT == start ]] || return 0
  local payload='' char
  local -i index
  for (( index=0; index < 20; ++index )); do
    IFS= builtin read -rsk 1 -t 0.2 char || return 0
    [[ $char == [RCG0-9] ]] || return 0
    payload+=$char
    if [[ $char == G ]]; then
      [[ $payload =~ '^R([0-9]{1,6})C([0-9]{1,6})G$' ]] || return 0
      local -i row=$(( 10#$match[1] )) col=$(( 10#$match[2] ))
      _cmdomen_prompt_text "$PS1"
      _cmdomen_input_offset "$BUFFER" "$REPLY" "$COLUMNS" "$row" "$col"
      CURSOR=$REPLY
      _cmdomen_step_paste 1 || true
      return 0
    fi
  done
  return 0
}

_cmdomen_report_cwd() {
  if [[ $PWD != "$_cmdomen_reported_directory" ]]; then
    local display_directory=${(%):-%~}
    display_directory=${display_directory//[[:cntrl:]]/?}
    builtin printf '\e]6977;cwd=%s\e\\' "${display_directory[-120,-1]}"
    local tab_directory=$PWD
    if [[ $tab_directory == *[[:cntrl:]]* ]]; then tab_directory=''; fi
    builtin printf '\e]6977;path=%s\e\\' "$tab_directory"
    _cmdomen_reported_directory=$PWD
  fi
}

_cmdomen_workbench_context() {
  _cmdomen_report_cwd
  [[ ${CMDOMEN_NATIVE_PROMPT-} == 1 ]] && return 0
  if [[ ${CMDOMEN_NATIVE_PROMPT-} != 0 ]] && {
    (( $+functions[p10k] || $+functions[prompt_powerlevel9k_setup] ||
       $+functions[starship_precmd] || ${+STARSHIP_SHELL} || $+functions[prompt_pure_setup] )) ||
    [[ -n ${ZSH_THEME-} ]]
  }; then
    return 0
  fi
  if (( ${+NO_COLOR} )); then
    PROMPT='%1~ %(!.#.❯) '
  else
    PROMPT='%F{116}%1~%f %(?.%F{116}.%F{210})%(!.#.❯)%f '
  fi
  RPROMPT=''
  return 0
}

_cmdomen_update_prompt() {
  emulate -L zsh
  if [[ ${RPROMPT-} != "$_cmdomen_rendered_prompt" ]]; then
    _cmdomen_base_prompt=${RPROMPT-}
  fi
  RPROMPT=$_cmdomen_base_prompt
  if (( _cmdomen_show_stats )) && [[ -n $_cmdomen_status ]]; then
    RPROMPT+="${RPROMPT:+  }${_cmdomen_status//\%/%%}${_cmdomen_branch:+  |  git $_cmdomen_branch}"
  fi
  _cmdomen_rendered_prompt=$RPROMPT
  return 0
}

_cmdomen_before_prompt() {
  local -i command_exit=$?
  emulate -L zsh
  if (( _cmdomen_tui )) && [[ -n $_cmdomen_command_started ]]; then
    local -i elapsed=$(( (EPOCHREALTIME - _cmdomen_command_started) * 1000 ))
    (( elapsed < 0 )) && elapsed=0
    builtin printf '\e]6977;exit=%d|%d\e\\' "$command_exit" "$elapsed"
    _cmdomen_command_started=''
  fi
  _cmdomen_branch=''
  if (( _cmdomen_show_stats || _cmdomen_tui )); then
    local ref branch
    if [[ -n $_cmdomen_head && -f $_cmdomen_head ]] && IFS= builtin read -r ref < "$_cmdomen_head"; then
      if [[ $ref == 'ref: refs/heads/'* ]]; then
        branch=${ref#ref: refs/heads/}
        # Treat repository data as text, never as prompt expansion syntax.
        branch=${branch//[^a-zA-Z0-9._\/-]/_}
        _cmdomen_branch=${branch[1,24]}
      elif [[ ${#ref} -ge 7 && $ref != *[^a-f0-9]* ]]; then
        _cmdomen_branch=${ref[1,7]}
      fi
    fi
  fi
  if (( _cmdomen_tui )) && [[ $_cmdomen_branch != "$_cmdomen_reported_branch" ]]; then
    # This is a display-only message consumed by the workspace's emulator.
    builtin printf '\e]6977;branch=%s\e\\' "$_cmdomen_branch"
    _cmdomen_reported_branch=$_cmdomen_branch
  fi
  if (( _cmdomen_tui )); then _cmdomen_workbench_context
  else _cmdomen_update_prompt
  fi
}

_cmdomen_read_metrics() {
  emulate -L zsh
  local line
  if [[ -n ${2-} ]] || ! IFS= builtin read -r -u "$1" line; then
    zle -F "$1"
    _cmdomen_watching=0
    return 0
  fi
  if [[ $line != "$_cmdomen_status" && $line == 'CPU '* && $line != *('$'|'`'|'\')* && $line != *[[:cntrl:]]* ]]; then
    _cmdomen_status=$line
    _cmdomen_update_prompt
    zle .reset-prompt
  fi
  return 0
}

_cmdomen_line_init() {
  _cmdomen_choice_buffer='' _cmdomen_dir_root=''
  _cmdomen_dirs=()
  if (( _cmdomen_tui )) && [[ $CONTEXT == start ]]; then
    builtin printf '\e]6977;prompt=on\e\\'
  fi
  if (( _cmdomen_show_stats && ! _cmdomen_watching )) && [[ $CONTEXT == start ]]; then
    zle -F "$_cmdomen_metrics_fd" _cmdomen_read_metrics
    _cmdomen_watching=1
    builtin print -r -u "$_cmdomen_control_fd" -- on 2>/dev/null
  fi
  return 0
}

_cmdomen_line_finish() {
  _cmdomen_clear_ghost
  _cmdomen_clear_paste
  _cmdomen_dismissed=''
  _cmdomen_hint ''
  if (( _cmdomen_tui )) && [[ $CONTEXT == start ]]; then
    builtin printf '\e]6977;prompt=off\e\\'
  fi
  if (( _cmdomen_watching )); then
    zle -F "$_cmdomen_metrics_fd"
    _cmdomen_watching=0
    builtin print -r -u "$_cmdomen_control_fd" -- off 2>/dev/null
  fi
  return 0
}

omen-stats() {
  if (( _cmdomen_tui )); then
    builtin print -r -- 'Press Ctrl+] and choose Show or Hide live stats.'
    return 0
  fi
  case ${1-} in
    on) _cmdomen_show_stats=1 ;;
    off) _cmdomen_show_stats=0 ;;
    '')
      local state=off
      if (( _cmdomen_show_stats )); then state=on; fi
      builtin print -r -- "Live stats are $state. Use omen-stats on or off."
      ;;
    *) builtin print -ru2 -- 'Usage: omen-stats on|off'; return 2 ;;
  esac
}

_cmdomen_cwd_changed
_cmdomen_before_prompt
add-zsh-hook chpwd _cmdomen_cwd_changed
add-zsh-hook precmd _cmdomen_before_prompt
add-zsh-hook preexec _cmdomen_before_command
add-zle-hook-widget line-init _cmdomen_line_init
add-zle-hook-widget line-finish _cmdomen_line_finish
add-zle-hook-widget line-pre-redraw _cmdomen_paste_redraw

# Both front-ends and --plain use the same review-before-running AI widget.
zle -A accept-line _cmdomen_original_accept
zle -N accept-line _cmdomen_review_or_accept
zle -N _cmdomen_interrupt
zle -N _cmdomen_ai_read
for _cmdomen_widget in input_start input_end delete_before delete_after insert_newline click_input; do
  zle -N "_cmdomen_$_cmdomen_widget"
done
for _cmdomen_widget in self-insert self-insert-unmeta quoted-insert backward-kill-word backward-kill-line \
    kill-word kill-line kill-whole-line yank yank-pop undo redo transpose-chars transpose-words; do
  zle -A "$_cmdomen_widget" "_cmdomen_original_$_cmdomen_widget"
  zle -N "$_cmdomen_widget" _cmdomen_edit_widget
done
unset _cmdomen_widget
zle -N _cmdomen_backward_char
zle -N _cmdomen_forward_char
zle -N _cmdomen_backward_delete
zle -N _cmdomen_forward_delete
zle -N _cmdomen_dismiss
zle -N bracketed-paste _cmdomen_bracketed_paste
zle_bracketed_paste=($'\e[?2004h' $'\e[?2004l')
for _cmdomen_keymap in emacs viins vicmd; do
  bindkey -M "$_cmdomen_keymap" '^C' _cmdomen_interrupt
  bindkey -M "$_cmdomen_keymap" '^G' _cmdomen_dismiss
  bindkey -M "$_cmdomen_keymap" $'\e[200~' bracketed-paste
  bindkey -M "$_cmdomen_keymap" $'\e[D' _cmdomen_backward_char
  bindkey -M "$_cmdomen_keymap" $'\eOD' _cmdomen_backward_char
  bindkey -M "$_cmdomen_keymap" $'\e[C' _cmdomen_forward_char
  bindkey -M "$_cmdomen_keymap" $'\eOC' _cmdomen_forward_char
  bindkey -M "$_cmdomen_keymap" '^?' _cmdomen_backward_delete
  bindkey -M "$_cmdomen_keymap" '^H' _cmdomen_backward_delete
  bindkey -M "$_cmdomen_keymap" $'\e[3~' _cmdomen_forward_delete
  bindkey -M "$_cmdomen_keymap" $'\e[1;9D' _cmdomen_input_start
  bindkey -M "$_cmdomen_keymap" $'\e[1;9C' _cmdomen_input_end
  bindkey -M "$_cmdomen_keymap" $'\e[1;3D' backward-word
  bindkey -M "$_cmdomen_keymap" $'\e[1;3C' forward-word
  bindkey -M "$_cmdomen_keymap" $'\eb' backward-word
  bindkey -M "$_cmdomen_keymap" $'\ef' forward-word
  bindkey -M "$_cmdomen_keymap" $'\e[3;9~' _cmdomen_delete_after
  bindkey -M "$_cmdomen_keymap" $'\e[13;2u' _cmdomen_insert_newline
  bindkey -M "$_cmdomen_keymap" $'\e[9999~' _cmdomen_click_input
  bindkey -M "$_cmdomen_keymap" '^W' backward-kill-word
  bindkey -M "$_cmdomen_keymap" '^U' backward-kill-line
  bindkey -M "$_cmdomen_keymap" $'\e\x7f' backward-kill-word
  bindkey -M "$_cmdomen_keymap" $'\e\x08' backward-kill-word
  # CSI-u and modifyOtherKeys can encode Backspace as either DEL or BS.
  for _cmdomen_backspace_code in 127 8; do
    bindkey -M "$_cmdomen_keymap" $'\e['"${_cmdomen_backspace_code};3u" backward-kill-word
    bindkey -M "$_cmdomen_keymap" $'\e[27;3;'"${_cmdomen_backspace_code}~" backward-kill-word
    bindkey -M "$_cmdomen_keymap" $'\e['"${_cmdomen_backspace_code};9u" _cmdomen_delete_before
    bindkey -M "$_cmdomen_keymap" $'\e[27;9;'"${_cmdomen_backspace_code}~" _cmdomen_delete_before
  done
done
unset _cmdomen_keymap _cmdomen_backspace_code

# Directory listing card. For a plain `ls` in cmdOmen the shell owns the layout:
# it emits the listing as OSC 6977 (so the app can draw a card) and then prints
# the same rows as plain text, which keeps the scrollback and any pipe honest.
# Anything the card cannot represent exactly goes to the real ls.
_cmdomen_ls() {
  emulate -L zsh
  setopt extended_glob null_glob
  local -a operands
  local arg opt_all=0 opt_almost=0
  for arg in "$@"; do
    case $arg in
      (-a) opt_all=1 ;;
      (-A) opt_almost=1 ;;
      (-F|-G) ;;
      (*) operands+=("$arg") ;;
    esac
  done
  if (( ${#operands} > 1 )) || [[ ! -t 1 ]]; then
    command ls "${_cmdomen_ls_flags[@]}" "$@"
    return
  fi
  local dir=${operands[1]:-.}
  if [[ ! -d $dir ]]; then
    command ls "${_cmdomen_ls_flags[@]}" "$@"
    return
  fi
  dir=${dir:a}
  local -a entries
  if (( opt_all || opt_almost )); then
    entries=($dir/*(ND:t))
  else
    entries=($dir/*(N:t))
  fi
  local count=${#entries}
  if (( count > 400 )) || [[ $dir == *[[:cntrl:]]* ]]; then
    command ls "${_cmdomen_ls_flags[@]}" "$@"
    return
  fi

  zmodload -F zsh/stat b:zstat 2>/dev/null
  local -A kind size
  local name entry
  local -a stat
  for name in $entries; do
    if [[ $name == *[[:cntrl:]]* ]]; then
      command ls "${_cmdomen_ls_flags[@]}" "$@"
      return
    fi
    entry=$dir/$name
    if [[ -L $entry ]]; then
      kind[$name]=l
    elif [[ -d $entry ]]; then
      kind[$name]=d
    elif [[ -f $entry && -x $entry ]]; then
      kind[$name]=x
    else
      kind[$name]=f
    fi
    if [[ ${kind[$name]} == (f|x) ]]; then
      if zstat -A stat -L +size -- $entry 2>/dev/null; then
        size[$name]=${stat[1]:-0}
      else
        size[$name]=0
      fi
    fi
  done

  # Folders first, everything else after, both sorted case-insensitively.
  local -a folders others ordered
  for name in $entries; do
    if [[ ${kind[$name]} == d ]]; then
      folders+=("$name")
    else
      others+=("$name")
    fi
  done
  folders=(${(oi)folders})
  others=(${(oi)others})
  ordered=($folders $others)

  local label longest=0
  for name in $ordered; do
    if [[ ${kind[$name]} == d ]]; then
      label=$name/
    else
      label=$name
    fi
    (( ${#label} > longest )) && longest=${#label}
  done
  local width=$(( longest + 6 ))
  (( width > 36 )) && width=36
  (( width < 1 )) && width=1
  local cols=$(( ${COLUMNS:-80} / width ))
  (( cols < 1 )) && cols=1
  (( cols > 40 )) && cols=40
  local body=0
  (( count > 0 )) && body=$(( (count + cols - 1) / cols ))
  local rows=$(( body + 2 ))

  local -a parts
  local escaped
  for name in $ordered; do
    escaped=${name//\\/\\\\}
    escaped=${escaped//\"/\\\"}
    if [[ ${kind[$name]} == (f|x) ]]; then
      parts+=("{\"n\":\"$escaped\",\"t\":\"${kind[$name]}\",\"s\":${size[$name]:-0}}")
    else
      parts+=("{\"n\":\"$escaped\",\"t\":\"${kind[$name]}\"}")
    fi
  done
  escaped=${dir//\\/\\\\}
  escaped=${escaped//\"/\\\"}
  local json="{\"dir\":\"$escaped\",\"cols\":$cols,\"rows\":$rows,\"items\":[${(j:,:)parts}]}"
  local encoded
  encoded=$(builtin print -rn -- "$json" | command base64 | command tr -d '\r\n')
  if (( ${#encoded} == 0 || ${#encoded} > 32000 )); then
    command ls "${_cmdomen_ls_flags[@]}" "$@"
    return
  fi

  builtin printf '\e]6977;list=%s\e\\' "$encoded"
  local header
  if (( count == 0 )); then
    header='Empty folder'
  else
    local folder_suffix='s' file_suffix='s'
    (( ${#folders} == 1 )) && folder_suffix=''
    (( ${#others} == 1 )) && file_suffix=''
    header="${#folders} folder${folder_suffix}, ${#others} file${file_suffix}"
  fi
  builtin print -r -- "$header"

  # The app draws the names on its card. Empty rows reserve the card's space and,
  # unlike a text grid, never re-wrap outside the card when the pane narrows.
  # Pipes and `ls -l` still get the real ls output (see the fallbacks above).
  local row
  for (( row = 0; row < body; row++ )); do builtin print; done
  builtin print
  return 0
}

# Colourful ls: folders bold blue, links cyan, executables green, with a type
# marker (/ folder, * executable, @ link). Anything the user already set wins;
# NO_COLOR or CMDOMEN_LS_COLORS=0 turns it off.
typeset -ga _cmdomen_ls_flags=()
if (( ! ${+NO_COLOR} )) && [[ ${CMDOMEN_LS_COLORS-1} != 0 ]]; then
  [[ -n ${CLICOLOR-} ]] || export CLICOLOR=1
  [[ -n ${LSCOLORS-} ]] || export LSCOLORS='ExGxFxdxCxegedabagacad'
  [[ -n ${LS_COLORS-} ]] || export LS_COLORS='di=1;34:ln=1;36:so=1;35:pi=33:ex=1;32:bd=34;46:cd=34;43:su=30;41:sg=30;46:tw=30;42:ow=30;43'
  if (( ! $+aliases[ls] && ! $+functions[ls] )); then
    if command ls --color=auto -d . >/dev/null 2>&1; then
      _cmdomen_ls_flags=(--color=auto -F)
    else
      _cmdomen_ls_flags=(-GF)
    fi
    if [[ ${TERM_PROGRAM-} == cmdOmen && ${CMDOMEN_LS_CARDS-1} != 0 ]]; then
      ls() { _cmdomen_ls "$@" }
    else
      alias ls="ls ${_cmdomen_ls_flags}"
    fi
  fi
  (( $+aliases[ll] || $+functions[ll] || $+commands[ll] )) || alias ll="command ls ${_cmdomen_ls_flags} -lh"
  (( $+aliases[la] || $+functions[la] || $+commands[la] )) || alias la="command ls ${_cmdomen_ls_flags} -lAh"
fi

if (( ! $+functions[command_not_found_handler] )); then
  command_not_found_handler() {
    builtin print -u2 -P -- "%F{210}✗ Command not found:%f ${1//\%/%%}"
    return 127
  }
fi

if (( _cmdomen_tui )); then
  setopt IGNORE_EOF
  zle -N _cmdomen_keep_session
  zle -N _cmdomen_clear_output
  for _cmdomen_keymap in emacs viins vicmd; do
    bindkey -M "$_cmdomen_keymap" '^D' _cmdomen_keep_session
    bindkey -M "$_cmdomen_keymap" '^L' _cmdomen_clear_output
    bindkey -M "$_cmdomen_keymap" $'\e[107;9u' _cmdomen_clear_output
  done
  unset _cmdomen_keymap
fi

# In the workspace, keep one inline provider so the hint matches what's on screen.
# In --plain, respect the provider already enabled by the user's profile.
if (( _cmdomen_tui && $+functions[_zsh_autosuggest_start] )); then
  typeset -g _ZSH_AUTOSUGGEST_DISABLED=1
fi
if (( _cmdomen_tui || ! $+functions[_zsh_autosuggest_start] )); then
  _cmdomen_seed_history
  add-zsh-hook zshaddhistory _cmdomen_on_history
  add-zle-hook-widget line-pre-redraw _cmdomen_redraw
  zle -N _cmdomen_accept_or_forward
  zle -N _cmdomen_dismiss
  zle -N _cmdomen_next_suggestion
  for _cmdomen_keymap in emacs viins; do
    bindkey -M "$_cmdomen_keymap" $'\e[C' _cmdomen_accept_or_forward
    bindkey -M "$_cmdomen_keymap" $'\eOC' _cmdomen_accept_or_forward
    bindkey -M "$_cmdomen_keymap" '^G' _cmdomen_dismiss
    bindkey -M "$_cmdomen_keymap" $'\e/' _cmdomen_next_suggestion
  done
  unset _cmdomen_keymap
fi
