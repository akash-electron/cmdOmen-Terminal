# cmdOmen PowerShell integration (Windows). Speaks the same OSC 6977 protocol as
# integration.zsh: exit, path, cwd, branch, prompt, cmd, ai, clear, list.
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
        Write-CmdOmenOsc 'ai' 'done'  # removes the inline loader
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

# Directory listing card: for a plain directory request in a cmdOmen terminal,
# ls/dir/gci emit the listing as OSC 6977 (so the app can draw a card) and then
# print the same rows as plain text. Any other use goes straight to Get-ChildItem.
if ($env:TERM_PROGRAM -eq 'cmdOmen' -and $env:CMDOMEN_LS_CARDS -ne '0') {
  function global:CmdOmen-List {
    try {
      if ($MyInvocation.PipelinePosition -lt $MyInvocation.PipelineLength) { Get-ChildItem @args; return }
      $force = $false
      $operands = @()
      foreach ($arg in $args) {
        if ($arg -is [string] -and $arg -eq '-Force') { $force = $true; continue }
        if ($arg -is [string] -and $arg.Length -gt 0 -and -not $arg.StartsWith('-')) { $operands += $arg; continue }
        Get-ChildItem @args
        return
      }
      if ($operands.Count -gt 1) { Get-ChildItem @args; return }
      $dir = if ($operands.Count -eq 1) { $operands[0] } else { '.' }
      if (-not (Test-Path -LiteralPath $dir -PathType Container)) { Get-ChildItem @args; return }

      $full = (Resolve-Path -LiteralPath $dir).ProviderPath
      if ($full -match '[\x00-\x1f\x7f-\x9f]') { Get-ChildItem @args; return }
      $entries = @(Get-ChildItem -LiteralPath $full -Force:$force -ErrorAction Stop)
      if ($entries.Count -gt 400) { Get-ChildItem @args; return }

      $folders = New-Object System.Collections.ArrayList
      $others = New-Object System.Collections.ArrayList
      foreach ($entry in $entries) {
        if ($entry.Name -match '[\x00-\x1f\x7f-\x9f]') { Get-ChildItem @args; return }
        $t = 'f'
        if ($entry.PSIsContainer) { $t = 'd' }
        elseif (($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { $t = 'l' }
        elseif (@('.exe', '.cmd', '.bat', '.ps1') -contains [string]$entry.Extension) { $t = 'x' }
        $item = [ordered]@{ n = [string]$entry.Name; t = $t }
        if ($t -eq 'f' -or $t -eq 'x') { $item['s'] = [long]$entry.Length }
        $object = [pscustomobject]$item
        if ($t -eq 'd') { [void]$folders.Add($object) } else { [void]$others.Add($object) }
      }
      $ordered = @()
      $ordered += @($folders | Sort-Object @{ Expression = { $_.n.ToLowerInvariant() } })
      $ordered += @($others | Sort-Object @{ Expression = { $_.n.ToLowerInvariant() } })
      $count = $ordered.Count

      $longest = 0
      foreach ($item in $ordered) {
        $length = $item.n.Length
        if ($item.t -eq 'd') { $length++ }
        if ($length -gt $longest) { $longest = $length }
      }
      $width = [Math]::Max(1, [Math]::Min(36, $longest + 6))
      $windowWidth = 80
      try { $windowWidth = [int]$Host.UI.RawUI.WindowSize.Width } catch { }
      if ($windowWidth -lt 1) { $windowWidth = 80 }
      $cols = [Math]::Max(1, [Math]::Min(40, [int][Math]::Floor($windowWidth / $width)))
      $body = 0
      if ($count -gt 0) { $body = [int][Math]::Ceiling($count / [double]$cols) }
      $rows = $body + 2

      $json = New-Object System.Text.StringBuilder
      [void]$json.Append('{"dir":"').Append($full.Replace('\', '\\').Replace('"', '\"')).Append('","cols":').Append($cols).Append(',"rows":').Append($rows).Append(',"items":[')
      $first = $true
      foreach ($item in $ordered) {
        if (-not $first) { [void]$json.Append(',') }
        $first = $false
        [void]$json.Append('{"n":"').Append($item.n.Replace('\', '\\').Replace('"', '\"')).Append('","t":"').Append($item.t).Append('"')
        if ($item.t -eq 'f' -or $item.t -eq 'x') { [void]$json.Append(',"s":').Append($item.s) }
        [void]$json.Append('}')
      }
      [void]$json.Append(']}')
      $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json.ToString()))
      if ($encoded.Length -eq 0 -or $encoded.Length -gt 32000) { Get-ChildItem @args; return }
      Write-CmdOmenOsc 'list' $encoded

      $header = 'Empty folder'
      if ($count -gt 0) {
        $folderCount = $folders.Count
        $fileCount = $others.Count
        $header = "$folderCount folder$(if ($folderCount -ne 1) { 's' }), $fileCount file$(if ($fileCount -ne 1) { 's' })"
      }
      Write-Host $header
      # The app draws the names on its card; empty rows reserve its space and
      # never re-wrap when the pane narrows. Pipelines still get Get-ChildItem.
      for ($row = 0; $row -lt $body; $row++) { Write-Host '' }
      Write-Host ''
    } catch {
      try { Get-ChildItem @args } catch { }
    }
  }
  Remove-Item Alias:ls,Alias:dir,Alias:gci -Force -ErrorAction SilentlyContinue
  Set-Alias -Name ls -Value CmdOmen-List -Scope Global -Option AllScope -Force
  Set-Alias -Name dir -Value CmdOmen-List -Scope Global -Option AllScope -Force
  Set-Alias -Name gci -Value CmdOmen-List -Scope Global -Option AllScope -Force
}
