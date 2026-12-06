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
typeset -g _cmdomen_paste='' _cmdomen_paste_badge=''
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
    POSTDISPLAY=' ⠋ asking AI…'
    return 0
  fi
  if [[ -n $_cmdomen_paste_badge && $CONTEXT == start && $ZLE_STATE != *isearch* ]]; then
    local style=fg=183,bg=54,bold
    (( ${+NO_COLOR} )) && style=underline
    POSTDISPLAY=$_cmdomen_paste_badge
    region_highlight=( "${(@)region_highlight:#* memo=cmdomen-paste}" )
    region_highlight+=( "${#BUFFER} $(( ${#BUFFER} + ${#POSTDISPLAY} )) $style memo=cmdomen-paste" )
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
  if (( _cmdomen_owns_ghost && CURSOR == ${#BUFFER} )) && [[ $POSTDISPLAY == "$_cmdomen_ghost" ]]; then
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
  if [[ -n $_cmdomen_paste_badge ]]; then
    _cmdomen_clear_paste
  elif (( _cmdomen_owns_ghost )); then
    _cmdomen_dismissed=$BUFFER
    _cmdomen_clear_ghost
  else
    zle .send-break
  fi
}

_cmdomen_clear_paste() {
  [[ -n $_cmdomen_paste_badge ]] || return 0
  if [[ $POSTDISPLAY == "$_cmdomen_paste_badge" ]]; then POSTDISPLAY=''; fi
  region_highlight=( "${(@)region_highlight:#* memo=cmdomen-paste}" )
  _cmdomen_paste='' _cmdomen_paste_badge=''
  builtin printf '\e]6977;paste=off\e\\'
}

_cmdomen_bracketed_paste() {
  if [[ $CONTEXT != start ]]; then zle .bracketed-paste; return; fi
  local pasted
  zle .bracketed-paste pasted || return
  pasted=${pasted//$'\r\n'/$'\n'}
  pasted=${pasted//$'\r'/$'\n'}
  if [[ $pasted != *$'\n'* && -z $_cmdomen_paste_badge ]]; then
    CUTBUFFER=$pasted
    LBUFFER+=$pasted
    return 0
  fi

  # The badge is display-only. The accept widget reveals the real text without evaluating it.
  _cmdomen_paste+=$pasted
  local breaks=${_cmdomen_paste//[^$'\n']/}
  local -i count=${#breaks}
  [[ $_cmdomen_paste != *$'\n' ]] && (( ++count ))
  local unit=lines
  (( count == 1 )) && unit=line
  _cmdomen_paste_badge=" [$count $unit pasted] "
  builtin printf '\e]6977;paste=on\e\\'
}

_cmdomen_review_or_accept() {
  if (( _cmdomen_ai_fd >= 0 )); then
    return 0
  elif [[ -n $_cmdomen_paste_badge ]]; then
    CUTBUFFER=$_cmdomen_paste
    LBUFFER+=$_cmdomen_paste
    _cmdomen_clear_paste
  elif [[ $CONTEXT == start && $BUFFER == '# '* && $BUFFER != *$'\n'* ]]; then
    _cmdomen_ask_command
  else
    zle _cmdomen_original_accept -- "$@"
  fi
}

_cmdomen_close_ai() {
  if (( _cmdomen_ai_fd >= 0 )); then
    zle -F "$_cmdomen_ai_fd"
    exec {_cmdomen_ai_fd}<&-
    _cmdomen_ai_fd=-1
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
  POSTDISPLAY=' ⠋ asking AI…'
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
    zle .delete-char-or-list
  fi
}

_cmdomen_clear_output() {
  builtin printf '\e[3J\e]6977;clear=output\e\\'
  zle .clear-screen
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
    PROMPT='%1~ %(?..[exit %?] )%(!.#.❯) '
  else
    PROMPT='%F{116}%1~%f %(?.%F{116}.%F{210}[exit %?] )%(!.#.❯)%f '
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

# Both front-ends and --plain use the same review-before-running AI widget.
zle -A accept-line _cmdomen_original_accept
zle -N accept-line _cmdomen_review_or_accept
zle -N _cmdomen_interrupt
zle -N _cmdomen_ai_read
for _cmdomen_keymap in emacs viins vicmd; do
  bindkey -M "$_cmdomen_keymap" '^C' _cmdomen_interrupt
done
unset _cmdomen_keymap

if (( _cmdomen_tui )); then
  setopt IGNORE_EOF
  zle_bracketed_paste=($'\e[?2004h' $'\e[?2004l')
  zle -N _cmdomen_keep_session
  zle -N _cmdomen_clear_output
  zle -N bracketed-paste _cmdomen_bracketed_paste
  for _cmdomen_keymap in emacs viins vicmd; do
    bindkey -M "$_cmdomen_keymap" '^D' _cmdomen_keep_session
    bindkey -M "$_cmdomen_keymap" '^L' _cmdomen_clear_output
    bindkey -M "$_cmdomen_keymap" $'\e[107;9u' _cmdomen_clear_output
    bindkey -M "$_cmdomen_keymap" $'\e[200~' bracketed-paste
    bindkey -M "$_cmdomen_keymap" '^W' backward-kill-word
    bindkey -M "$_cmdomen_keymap" '^U' backward-kill-line
    bindkey -M "$_cmdomen_keymap" $'\e\x7f' backward-kill-word
    bindkey -M "$_cmdomen_keymap" $'\e\x08' backward-kill-word
    # CSI-u and modifyOtherKeys can encode Backspace as either DEL or BS.
    for _cmdomen_backspace_code in 127 8; do
      bindkey -M "$_cmdomen_keymap" $'\e['"${_cmdomen_backspace_code};3u" backward-kill-word
      bindkey -M "$_cmdomen_keymap" $'\e[27;3;'"${_cmdomen_backspace_code}~" backward-kill-word
      bindkey -M "$_cmdomen_keymap" $'\e['"${_cmdomen_backspace_code};9u" backward-kill-line
      bindkey -M "$_cmdomen_keymap" $'\e[27;9;'"${_cmdomen_backspace_code}~" backward-kill-line
    done
  done
  unset _cmdomen_keymap _cmdomen_backspace_code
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
