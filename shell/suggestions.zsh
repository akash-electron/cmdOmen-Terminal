# Data only. These examples are never invoked by the suggestion engine.
typeset -ga _cmdomen_catalog=(
  'git|git status|Show working tree changes'
  'git|git diff|Review unstaged changes'
  'git|git diff --staged|Review staged changes'
  'git|git log --oneline|Show a compact commit log'
  'git|git branch --all|List local and remote branches'
  'git|git switch -|Return to the previous branch'
  'git|git remote -v|List Git remotes'
  'git|git fetch|Download remote refs without merging'
  'git|git pull --ff-only|Update the branch only if it can fast-forward'
  'github|gh status|Show your GitHub activity'
  'github|gh pr list|List pull requests'
  'github|gh pr view|Show details of the current pull request'
  'github|gh pr status|Check your pull requests'
  'github|gh pr checks|Show pull request checks'
  'github|gh issue list|List open issues'
  'github|gh issue status|Check your issues'
  'github|gh repo view|Show repository details'
  'github|gh run list|List workflow runs'
  'github|gh auth status|Check GitHub CLI sign-in'
  'unix|ls -la|List files and hidden entries'
  'unix|ls -lh|List files with readable sizes'
  'unix|df -h|Show free disk space'
  'unix|du -sh .|Show the size of this directory'
  'unix|ps aux|List running processes'
  'unix|grep -n |Show line numbers for text matches'
  'unix|find . -type f|Find files under this directory'
  'unix|uname -a|Show system information'
  'linux|free -h|Show Linux memory and swap usage'
  'linux|lsblk -f|List Linux disks and filesystems'
  'linux|ip addr show|List Linux network addresses'
  'linux|systemctl status|Show systemd service status'
  'linux|journalctl -n 50|Read the last 50 system log entries'
)

typeset -g _cmdomen_choice_buffer='' _cmdomen_dir_root=''
typeset -gi _cmdomen_choice_index=1 _cmdomen_dir_exists=0
typeset -ga _cmdomen_choices=() _cmdomen_sources=() _cmdomen_details=() _cmdomen_dirs=()

_cmdomen_offer() {
  local text=$1
  [[ $text == "$BUFFER"?* ]] || return 0
  (( ${_cmdomen_choices[(Ie)$text]} )) && return 0
  _cmdomen_choices+=( "$text" )
  _cmdomen_sources+=( "$2" )
  _cmdomen_details+=( "$3" )
}

# Decode one unfinished path. Never expand variables, globs, or shell code.
_cmdomen_decode_path() {
  local raw=$1 quote=$2 char next
  local -i i
  REPLY=''
  for (( i=1; i <= ${#raw}; i++ )); do
    char=$raw[i]
    case $quote in
      "'") [[ $char == "'" ]] && return 1 ;;
      '"')
        case $char in
          '"'|'$'|'`'|'!') return 1 ;;
          \\)
            (( i < ${#raw} )) || return 1
            next=$raw[i+1]
            case $next in
              '"'|'$'|'`'|\\) char=$next; (( i++ )) ;;
              '!') return 1 ;;
            esac ;;
        esac ;;
      *)
        case $char in
          \\) (( i < ${#raw} )) || return 1; char=$raw[i+1]; (( i++ )) ;;
          '~') (( i == 1 )) || return 1 ;;
          [[:space:]]|\'|\"|';'|'&'|'|'|'<'|'>'|'$'|'`'|'*'|'?'|'['|']'|'{'|'}'|'('|')'|'!'|'#'|'^'|'=') return 1 ;;
        esac ;;
    esac
    REPLY+=$char
  done
  return 0
}

_cmdomen_offer_path() {
  local rest=$1 quote=$2 detail=$3
  case $quote in
    "'") rest=${(qq)rest}; rest=${rest[2,-1]} ;;
    '"')
      # An unescaped ! in double quotes can trigger zsh history expansion.
      if [[ $rest == *'!'* ]]; then rest=\"${(qq)rest}
      else rest=${(qqq)rest}; rest=${rest[2,-1]}
      fi ;;
    *)
      if [[ $rest == *'!'* ]]; then rest=${(qq)rest}
      else rest=${(q)rest}
      fi ;;
  esac
  _cmdomen_offer "$BUFFER$rest" folder "$detail"
}

_cmdomen_directory_choices() {
  local raw=${1## #} quote='' REPLY path stem='' prefix root name rest
  if [[ $raw == [\'\"]* ]]; then quote=$raw[1]; raw=${raw[2,-1]}; fi
  _cmdomen_decode_path "$raw" "$quote" || return 0
  path=$REPLY

  if [[ -z $quote && $raw == '~' ]]; then
    _cmdomen_offer "$BUFFER/" folder 'Start a path in your home directory'
    return 0
  fi
  # Leave options, directory-stack indexes, and named home directories to Tab.
  [[ $path == [-+]* || ( -z $quote && $raw == '~'* && $raw != '~/'* ) ]] && return 0
  if [[ $path == */* ]]; then stem=${path%/*}/; fi
  prefix=${path##*/}
  if [[ -z $quote && $raw == '~/'* ]]; then root=$HOME/${stem[3,-1]}
  elif [[ $stem == /* ]]; then root=$stem
  else root=$PWD/$stem
  fi

  # Cache one directory for this prompt: typing or cycling a prefix is in-memory.
  if [[ $root != "$_cmdomen_dir_root" ]]; then
    _cmdomen_dir_root=$root
    _cmdomen_dirs=()
    _cmdomen_dir_exists=0
    if [[ -d $root ]]; then
      _cmdomen_dir_exists=1
      _cmdomen_dirs=( "$root"*(ND-/) )
      _cmdomen_dirs=( "${(@)_cmdomen_dirs:t}" )
    fi
  fi
  (( _cmdomen_dir_exists )) || return 0

  if [[ $prefix == '.' ]]; then
    _cmdomen_offer_path . "$quote" 'Go up one directory'
  elif [[ $prefix == '..' && -n $quote ]]; then
    _cmdomen_offer_path '' "$quote" 'Go up one directory'
  fi

  local pattern="${(b)prefix}*"
  for name in "${(@M)_cmdomen_dirs:#${~pattern}}"; do
    [[ $name == .* && $prefix != .* ]] && continue
    [[ $name == *[[:cntrl:]]* || ${#name} -gt 255 ]] && continue
    rest=${name:${#prefix}}
    [[ -z $rest && -z $quote ]] && continue
    # A dash or plus at the start of an argument can be a cd flag or stack index.
    if [[ -z $path && $rest == [-+]* ]]; then rest=./$rest; fi
    _cmdomen_offer_path "$rest" "$quote" 'Open directory'
    (( $#_cmdomen_choices >= 7 )) && break
  done
  if [[ -z $prefix ]]; then _cmdomen_offer_path .. "$quote" 'Go up one directory'; fi
}

_cmdomen_find_choices() {
  emulate -L zsh
  setopt extendedglob
  _cmdomen_choice_buffer=$BUFFER
  _cmdomen_choice_index=1
  _cmdomen_choices=() _cmdomen_sources=() _cmdomen_details=()

  if [[ $BUFFER == 'cd '* ]]; then
    _cmdomen_directory_choices "${BUFFER#cd }"
    return 0
  fi

  # Quote pattern syntax in the user's input; look for a literal longer match.
  local pattern="${(b)BUFFER}?*"
  _cmdomen_offer "${_cmdomen_here[(r)$pattern]-}" project 'Used in this Git project'
  _cmdomen_offer "${_cmdomen_recent[(r)$pattern]-}" history 'Previously used command'
  (( ${#BUFFER} >= 2 )) || return 0
  local entry source text
  for entry in "${_cmdomen_catalog[@]}"; do
    source=${entry%%|*}
    entry=${entry#*|}
    text=${entry%%|*}
    _cmdomen_offer "$text" "$source" "${entry#*|}"
    (( $#_cmdomen_choices >= 12 )) && break
  done
  return 0
}
