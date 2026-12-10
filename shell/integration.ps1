# cmdOmen PowerShell integration (Windows). Speaks the same OSC 6977 protocol as
# integration.zsh: exit, path, cwd, branch, prompt, cmd, ai, clear.
# Works on Windows PowerShell 5.1 (PSReadLine 2.0) and PowerShell 7. Never throws.
if ($env:CMDOMEN_SESSION -ne '1') { return }

try {
  [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
  $global:OutputEncoding = [Text.UTF8Encoding]::new($false)
} catch { }

$global:CmdOmenCommandStarted = $null
try { $global:CmdOmenOriginalPrompt = (Get-Command prompt -CommandType Function -ErrorAction Stop).ScriptBlock }
catch { $global:CmdOmenOriginalPrompt = { "PS $($executionContext.SessionState.Path.CurrentLocation)$('>' * ($nestedPromptLevel + 1)) " } }

function global:Write-CmdOmenOsc {
  param([string]$Type, [string]$Value = '')
  try { [Console]::Write("$([char]27)]6977;$Type=$Value$([char]27)\") } catch { }
}

function global:prompt {
  # Read the status of the user's command before anything here changes it.
  $success = $global:?
  $lastExit = $global:LASTEXITCODE
  try {
    if ($null -ne $global:CmdOmenCommandStarted) {
      $elapsed = ([Diagnostics.Stopwatch]::GetTimestamp() - $global:CmdOmenCommandStarted) * 1000 / [Diagnostics.Stopwatch]::Frequency
      $duration = [Math]::Max(0, [long]$elapsed)
      $code = if ($success) { 0 } elseif ($lastExit -is [int] -and $lastExit -ne 0) { $lastExit } else { 1 }
      $code = [Math]::Max(0, [Math]::Min(255, $code))
      Write-CmdOmenOsc 'exit' "$code|$duration"
      $global:CmdOmenCommandStarted = $null
    }

    $path = ''
    if ($PWD.Provider.Name -eq 'FileSystem') { $path = [IO.Path]::GetFullPath([string]$PWD.ProviderPath) }
    if ($path -and $path -notmatch '[\x00-\x1f\x7f]') { Write-CmdOmenOsc 'path' $path }

    $display = $path
    $homePath = [IO.Path]::GetFullPath([string]$HOME)
    if ($display -and $display.StartsWith($homePath, [StringComparison]::OrdinalIgnoreCase)) { $display = "~$($display.Substring($homePath.Length))" }
    $display = $display -replace '[\x00-\x1f\x7f]', '?'
    if ($display.Length -gt 120) { $display = $display.Substring($display.Length - 120) }
    Write-CmdOmenOsc 'cwd' $display

    $branch = ''
    if ($path -and (Get-Command git -CommandType Application -ErrorAction SilentlyContinue)) {
      $name = & git -C $path branch --show-current 2>$null | Select-Object -First 1
      if ($name) { $branch = ([string]$name).Trim() -replace '[^A-Za-z0-9._/-]', '_' }
      if ($branch.Length -gt 24) { $branch = $branch.Substring(0, 24) }
    }
    Write-CmdOmenOsc 'branch' $branch
    Write-CmdOmenOsc 'prompt' 'on'
  } catch { }

  # Give the user's prompt the same $LASTEXITCODE it would have seen without cmdOmen.
  $global:LASTEXITCODE = $lastExit
  $original = 'PS> '
  try { $original = (& $global:CmdOmenOriginalPrompt) -join '' } catch { }
  $global:LASTEXITCODE = $lastExit
  return $original
}

if (-not (Get-Module PSReadLine)) { Import-Module PSReadLine -ErrorAction SilentlyContinue }
if (-not (Get-Module PSReadLine)) { return }

try {
  Set-PSReadLineKeyHandler -Key Enter -BriefDescription 'cmdOmen accept line' -ScriptBlock {
    $line = ''; $cursor = 0
    try {
      [Microsoft.PowerShell.PSConsoleReadLine]::GetBufferState([ref]$line, [ref]$cursor)
      if ($line -match '^#\s*(\S.*)$') {
        # "# find big files" asks AI for a command and puts it on the line, unrun.
        $request = $Matches[1]
        Write-CmdOmenOsc 'ai' ([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($request)))
        $saved = $global:LASTEXITCODE
        $answer = (& $env:CMDOMEN_NODE $env:CMDOMEN_CLI ai --command -- $request 2>$null | Out-String).Trim()
        $ok = $LASTEXITCODE -eq 0
        $global:LASTEXITCODE = $saved
        Write-CmdOmenOsc 'prompt' 'on'  # hides the 'Asking AI' indicator
        if ($ok -and $answer -and $answer.Length -le 8192 -and $answer -notmatch '[\x00-\x1f\x7f-\x9f]') {
          [Microsoft.PowerShell.PSConsoleReadLine]::RevertLine()
          [Microsoft.PowerShell.PSConsoleReadLine]::Insert($answer)
        } else {
          [Microsoft.PowerShell.PSConsoleReadLine]::Ding()
        }
        return
      }
      Write-CmdOmenOsc 'prompt' 'off'
      if ($line.Trim() -and $line.Length -le 12000) {
        Write-CmdOmenOsc 'cmd' ([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($line)))
        $global:CmdOmenCommandStarted = [Diagnostics.Stopwatch]::GetTimestamp()
      }
    } catch { }
    [Microsoft.PowerShell.PSConsoleReadLine]::AcceptLine()
  }
  # Clear output (Ctrl+Shift+L in cmdOmen sends Ctrl+L): also drop the block list.
  Set-PSReadLineKeyHandler -Chord 'Ctrl+l' -BriefDescription 'cmdOmen clear' -ScriptBlock {
    try { [Console]::Write("$([char]27)[3J$([char]27)]6977;clear=output$([char]27)\") } catch { }
    [Microsoft.PowerShell.PSConsoleReadLine]::ClearScreen()
  }
  # cmdOmen sends Ctrl+W for Ctrl+Backspace.
  Set-PSReadLineKeyHandler -Chord 'Ctrl+w' -Function BackwardKillWord
} catch { }
