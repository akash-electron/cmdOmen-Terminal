typeset -g _cmdomen_boot_dir=$ZDOTDIR
# /etc/zshrc runs before our private .zshrc and Apple Terminal otherwise writes
# session files into the package's temporary ZDOTDIR.
export SHELL_SESSIONS_DISABLE=1
if [[ $CMDOMEN_BOOT_PRIVATE == 1 ]]; then
  unset HISTFILE
  SAVEHIST=0
fi
typeset -g _cmdomen_private=$CMDOMEN_BOOT_PRIVATE _cmdomen_show_stats=$CMDOMEN_BOOT_STATS _cmdomen_tui=$CMDOMEN_BOOT_TUI
typeset -g _cmdomen_user_has_zdotdir=$CMDOMEN_BOOT_HAS_ZDOTDIR _cmdomen_user_zdotdir=$CMDOMEN_BOOT_ZDOTDIR
unset CMDOMEN_BOOT_PRIVATE CMDOMEN_BOOT_STATS CMDOMEN_BOOT_TUI CMDOMEN_BOOT_HAS_ZDOTDIR CMDOMEN_BOOT_ZDOTDIR

if [[ $_cmdomen_tui != 1 ]]; then
  exec {_cmdomen_metrics_fd}<&3 {_cmdomen_control_fd}>&4
  exec 3<&- 4>&-
fi

_cmdomen_restore_zdotdir() {
  if [[ $_cmdomen_user_has_zdotdir == 1 ]]; then
    export ZDOTDIR=$_cmdomen_user_zdotdir
  else
    unset ZDOTDIR
  fi
  unset _cmdomen_user_has_zdotdir _cmdomen_user_zdotdir
}

if [[ $_cmdomen_private != 1 ]]; then
  # System /etc/zshrc (and the user's .zshrc) must see the user's real
  # ZDOTDIR, not the package directory. zsh sources those files itself.
  _cmdomen_restore_zdotdir
  if [[ -r ${ZDOTDIR-$HOME}/.zshenv ]]; then
    builtin source "${ZDOTDIR-$HOME}/.zshenv"
  fi
fi

_cmdomen_start_on_prompt() {
  [[ -n ${_cmdomen_boot_dir-} ]] || return 0
  add-zsh-hook -d precmd _cmdomen_start_on_prompt
  add-zle-hook-widget -d line-init _cmdomen_start_on_prompt
  local integration="$_cmdomen_boot_dir/integration.zsh"
  unset _cmdomen_boot_dir _cmdomen_private
  unfunction _cmdomen_restore_zdotdir
  if [[ -o zle ]]; then
    builtin source "${integration:h}/suggestions.zsh"
    builtin source "$integration"
    if [[ -n ${WIDGET-} ]]; then
      _cmdomen_line_init
      zle .reset-prompt
    fi
  fi
  return 0
}

autoload -Uz add-zsh-hook add-zle-hook-widget
add-zsh-hook precmd _cmdomen_start_on_prompt
if zmodload zsh/zle 2>/dev/null; then
  add-zle-hook-widget line-init _cmdomen_start_on_prompt
fi
