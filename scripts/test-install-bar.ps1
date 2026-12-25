# Tries the progress bar of install.ps1 for real: a big download, and a silent command. The bar only
# shows in a console, which the CI does not have: this runs the check in a new one.
# Usage: powershell -File scripts/test-install-bar.ps1
param([string]$Report)
$ErrorActionPreference = 'Stop'

if (-not $Report) {
    $file = Join-Path ([IO.Path]::GetTempPath()) 'install-bar.txt'
    Remove-Item $file -ErrorAction SilentlyContinue
    $shell = (Get-Process -Id $PID).Path
    Start-Process $shell "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Report `"$file`"" -Wait -WindowStyle Hidden
    if (-not (Test-Path $file)) { throw 'the check did not finish' }
    $text = Get-Content -Raw $file
    Write-Host "PowerShell $($PSVersionTable.PSVersion):`n$text"
    foreach ($expected in 'downloaded: True, over 100 MB: True', '#{50} 100 %', 'working\.\.\. [1-9]', 'code: 7') {
        if ($text -notmatch $expected) { throw "missing: $expected" }
    }
    return
}

try {
    # The functions of the installer only: the rest installs.
    $script = Get-Content -Raw (Join-Path $PSScriptRoot '../install.ps1')
    . ([scriptblock]::Create($script.Substring(0, $script.IndexOf('$work = '))))
    $download = Join-Path ([IO.Path]::GetTempPath()) 'install-bar.bin'
    $done = Fetch-Big "https://github.com/$Repo/releases/download/v0.9.6/free-context-windows-x64.exe" $download
    # Read in the console itself, while the line is still there.
    $screen = {
        $ui = $Host.UI.RawUI
        $all = New-Object System.Management.Automation.Host.Rectangle 0, 0, ($ui.BufferSize.Width - 1), $ui.CursorPosition.Y
        -join ($ui.GetBufferContents($all) | ForEach-Object { $_.Character })
    }
    $lines = @("downloaded: $done, over 100 MB: $((Get-Item $download).Length -gt 100MB)", (& $screen))
    Busy { cmd /c 'ping -n 4 127.0.0.1 >nul & exit 7'; $script:code = $LASTEXITCODE; $script:shown = & $screen }
    $lines += $shown, "code: $code"
    Remove-Item $download
} catch { $lines = "failed: $_" }
Set-Content $Report $lines
