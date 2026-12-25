# Free-Context installer for Windows (PowerShell 5.1 or 7).
#
#   irm https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.ps1 | iex
#   & ([scriptblock]::Create((irm .../install.ps1))) -Server     # a team server: no agent setup
#   & ([scriptblock]::Create((irm .../install.ps1))) -Connect http://server:8789 -Token fc_...
#                                                                # a light client of a team server
#
# It asks two questions, each answered by a parameter or a variable instead:
#   - how to use it: everything on this machine (default), a team server only (-Server), or a
#     light client of a team server (-Connect). $env:FREE_CONTEXT_MODE = all|server|client; for a
#     client, $env:FREE_CONTEXT_SERVER and $env:FREE_CONTEXT_TOKEN give the server and the token.
#   - what to install: the latest release (default), the latest pre-release, or the main branch.
#     -Channel stable|prerelease|main, or a version to build from its source (v0.7.0);
#     $env:FREE_CONTEXT_CHANNEL does the same.
# With no console, the defaults apply (the newest pre-release when there is no full release yet).
#
# Where Free-Context comes from, first that works:
#   1. the standalone binary of the latest GitHub release, which needs nothing else; it goes to
#      %LOCALAPPDATA%\Programs\free-context, added to your PATH;
#   2. with Node.js 24+ and npm: the source of that release, or of the main branch;
#   3. git clone, which uses your own git credentials (useful for a private repository).
# Set $env:GITHUB_TOKEN to download from a private repository without git.
param([switch]$Server, [string]$Connect, [string]$Token, [string]$Channel)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # the progress bar makes downloads very slow

$Repo = 'Capitaine-steeve78/free-context'

# throw, not exit: with "irm | iex", exit would close the PowerShell window.
function Fail($message) { throw "Free-Context install failed: $message" }
function Step($message) { Write-Host "==> $message" }

$headers = @{ 'User-Agent' = 'free-context-installer' }

# With the token when there is one, then without: the repository is public, so an expired token must
# not stop the install.
function Get-Url($url, $options = @{}) {
    if ($env:GITHUB_TOKEN) {
        $signed = $headers + @{ Authorization = "Bearer $env:GITHUB_TOKEN" }
        try { return Invoke-WebRequest -Uri $url -Headers $signed -UseBasicParsing @options } catch { }
    }
    Invoke-WebRequest -Uri $url -Headers $headers -UseBasicParsing @options
}

# Downloads to a file; returns $false on any HTTP error instead of stopping.
function Fetch($url, $file) {
    try { Get-Url $url @{ OutFile = $file }; return $true }
    catch { return $false }
}

# The same for a big file, with a progress bar in a console.
function Fetch-Big($url, $file) {
    if (-not [Console]::IsOutputRedirected) {
        $response = $null
        $out = $null
        try {
            $request = [Net.WebRequest]::Create($url)
            $request.UserAgent = $headers['User-Agent']
            $response = $request.GetResponse()
            $in = $response.GetResponseStream()
            $out = [IO.File]::Create($file)
            $buffer = New-Object byte[] 1MB
            $received = 0
            $shown = -1
            while (($count = $in.Read($buffer, 0, $buffer.Length)) -gt 0) {
                $out.Write($buffer, 0, $count)
                $received += $count
                $percent = [Math]::Floor(100 * $received / $response.ContentLength)
                if ($percent -ne $shown) {
                    Write-Host -NoNewline ("`r{0} {1,3} %" -f ('#' * [Math]::Floor($percent / 2)).PadRight(50), $percent)
                    $shown = $percent
                }
            }
            if ($received -eq $response.ContentLength) { return $true }
        } catch { } finally {
            if ($out) { $out.Dispose() }
            if ($response) { $response.Dispose() }
            if ($out) { Write-Host '' }
        }
    }
    Fetch $url $file # without the bar, and with the token
}

# Runs a long command that says nothing. In a console, the seconds going by show that it still works.
function Busy($command) {
    if ([Console]::IsOutputRedirected) { & $command; return }
    $ticker = [powershell]::Create().AddScript({
        for ($seconds = 0; ; $seconds++) { [Console]::Write("`r    working... $seconds s"); Start-Sleep 1 }
    })
    $ticker.BeginInvoke() | Out-Null
    try { & $command }
    finally {
        $ticker.Stop()
        $ticker.Dispose()
        [Console]::Write("`r$(' ' * 40)`r")
    }
}

$work = Join-Path ([IO.Path]::GetTempPath()) "free-context-install-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory $work | Out-Null
try {
    $interactive = [Environment]::UserInteractive -and -not [Console]::IsInputRedirected
    # With "irm | iex" there are no parameters: the variables are the only way.
    $mode = $env:FREE_CONTEXT_MODE
    if ($Server) { $mode = 'server' }
    if ($Connect) { $mode = 'client' }
    if (-not $mode -and $interactive) {
        Write-Host "How will you use Free-Context?`n  1. everything on this machine: plugged into your agents (default)`n  2. a team server only: no agent setup here`n  3. a light client of a team server (its address and your token are asked next)"
        $answer = Read-Host 'Your choice [1]'
        $mode = switch ($answer) { '2' { 'server' } '3' { 'client' } default { 'all' } }
    }
    if (-not $mode) { $mode = 'all' }
    if ('all', 'server', 'client' -notcontains $mode) { Fail 'FREE_CONTEXT_MODE must be all, server or client.' }
    if ($mode -eq 'client') {
        if (-not $Connect) { $Connect = $env:FREE_CONTEXT_SERVER }
        if (-not $Token) { $Token = $env:FREE_CONTEXT_TOKEN }
        if (-not $Connect -and $interactive) { $Connect = Read-Host 'Team server address (http://<server>:8789)' }
        if (-not $Token -and $interactive) {
            $secure = Read-Host 'Your team token (fc_..., not shown)' -AsSecureString
            $Token = [Net.NetworkCredential]::new('', $secure).Password
        }
        if (-not $Connect -or -not $Token) { Fail 'a light client needs the server and a token: -Connect and -Token.' }
    }

    if (-not $Channel) { $Channel = $env:FREE_CONTEXT_CHANNEL }
    if (-not $Channel -and $interactive) {
        Write-Host "What to install?`n  1. the latest release (default)`n  2. the latest pre-release`n  3. the main branch (built from source, needs Node.js 24+)`n  4. a version of your choice (built from source, needs Node.js 24+)"
        $answer = Read-Host 'Your choice [1]'
        $Channel = switch ($answer) { '2' { 'prerelease' } '3' { 'main' } '4' { Read-Host 'Which version (for example v0.7.0)' } default { 'stable' } }
    }
    if (-not $Channel) { $Channel = 'stable' }
    # A version to build from source. For the updates it is as main: never installed by itself.
    $wanted = $null
    if ($Channel -match '^v\d+\.\d+\.\d+') { $wanted = $Channel; $Channel = 'main' }
    if ('stable', 'prerelease', 'main' -notcontains $Channel) { Fail '-Channel must be stable, prerelease, main or a version such as v0.7.0.' }

    # The release workflow writes the newest version of each channel in this file, with the SHA-256 GitHub
    # computed for its files. Unlike GitHub's API, it has no limit of requests per hour.
    $release = $null
    if ($Channel -ne 'main') {
        try { $release = ((Get-Url "https://raw.githubusercontent.com/$Repo/main/docs/updates.json").Content | ConvertFrom-Json).$Channel }
        catch { Fail 'cannot read the list of versions from GitHub: check your connection, then try again.' }
    }
    $tag = if ($release) { "v$($release.version)" } else { $wanted }
    Step "Installing $(if ($tag) { $tag } else { 'the main branch' })"
    $download = "https://github.com/$Repo/releases/download/$tag"
    $binDir = Join-Path $env:LOCALAPPDATA 'Programs\free-context'
    $downloaded = Join-Path $work 'free-context.exe'
    $package = $null # built from source when there is no binary
    # The name given by .github/workflows/release.yml.
    if ($Channel -ne 'main' -and (Fetch-Big "$download/free-context-windows-x64.exe" $downloaded)) {
        $expected = $release.files.'free-context-windows-x64.exe'
        if (-not $expected) { Fail 'no SHA-256 published for the binary: nothing was installed.' }
        if ((Get-FileHash $downloaded -Algorithm SHA256).Hash.ToLower() -ne $expected) {
            Fail 'the downloaded binary does not match its published SHA-256: nothing was installed.'
        }
        Step "Installing the standalone binary in $binDir"
        New-Item -ItemType Directory -Force $binDir | Out-Null
        $exe = Join-Path $binDir 'free-context.exe'
        # Windows refuses to overwrite a running program but lets it be renamed: free-context may be in use.
        # An old copy may itself still be running (a MCP server not restarted yet): it is then left,
        # and removed by a later install.
        $old = $null
        if (Test-Path $exe) {
            Get-ChildItem "$exe.old*" -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
            $old = "$exe.old-$(Get-Date -Format yyyyMMddHHmmss)"
            Move-Item $exe $old -Force
        }
        try { Move-Item $downloaded $exe }
        catch {
            # An antivirus or a lock: without the old one back, there would be no program left.
            if ($old) { Move-Item $old $exe }
            throw
        }
        $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
        if (($userPath -split ';') -notcontains $binDir) {
            [Environment]::SetEnvironmentVariable('Path', "$binDir;$userPath", 'User')
            Write-Host "Added $binDir to your PATH (new terminals)."
        }
        $env:Path = "$binDir;$env:Path"
    } elseif (-not (Get-Command node -ErrorAction SilentlyContinue)) {
        Fail 'building Free-Context from source needs Node.js 24 or newer: https://nodejs.org'
    } elseif ([int]((node --version) -replace '^v(\d+).*', '$1') -lt 24) {
        Fail "Node.js 24 or newer is required (found $(node -v))."
    } elseif (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        Fail 'npm is required (it comes with Node.js).'
    } else {
        $ref = if ($tag) { $tag } else { 'main' }
        Step "Building from source ($ref)"
        $src = Join-Path $work 'src'
        New-Item -ItemType Directory $src | Out-Null
        $archive = Join-Path $work 'source.tgz'
        if (Fetch "https://api.github.com/repos/$Repo/tarball/$ref" $archive) {
            tar -xzf $archive -C $src --strip-components=1
            if ($LASTEXITCODE -ne 0) { Fail 'could not extract the source archive.' }
            # GitHub names the folder of the archive after the commit.
            $commit = (@(tar -tzf $archive)[0] -replace '^.*-([0-9a-f]{7})[0-9a-f]*/$', '$1')
        } else {
            $cloned = $false
            if (Get-Command git -ErrorAction SilentlyContinue) {
                git clone --quiet --depth 1 --branch $ref "https://github.com/$Repo.git" $src 2>$null
                $cloned = $LASTEXITCODE -eq 0
                if ($cloned) { $commit = git -C $src rev-parse --short=7 HEAD }
            }
            if (-not $cloned) {
                Fail ("cannot download the source of $ref. Check that this version exists: https://github.com/$Repo/tags. " +
                    "If the repository is private, set `$env:GITHUB_TOKEN (a token that can read it).")
            }
        }
        Push-Location $src
        try {
            # Shown by Free-Context (dashboard, ctx_update): it does not update itself in this mode.
            $builtFrom = if ($ref -eq 'main') { "main, $commit" } else { $ref }
            npm pkg set "builtFrom=$builtFrom"
            # Tags before v0.7.0 carry the previous number.
            if ($ref -ne 'main' -and (Test-Path scripts/set-version.mjs)) { node scripts/set-version.mjs $ref | Out-Null }
            if ($LASTEXITCODE -ne 0) { Fail 'the version could not be written.' }
            Busy { npm ci --silent --no-audit --no-fund }
            if ($LASTEXITCODE -ne 0) { Fail 'the build failed (see the messages above).' }
            # In the package, so that the global install takes the locked versions.
            Copy-Item package-lock.json npm-shrinkwrap.json
            Busy { npm pack --silent --pack-destination $work | Out-Null }
            if ($LASTEXITCODE -ne 0) { Fail 'packing failed (see the messages above).' }
        } finally { Pop-Location }
        $package = (Get-ChildItem $work -Filter 'free-context-*.tgz' | Select-Object -First 1).FullName
    }

    if ($package) {
        Step 'Installing the free-context command'
        # The binary of an earlier install would be found first. Renamed, as it may be running: a later
        # install of the binary removes it.
        $exe = Join-Path $binDir 'free-context.exe'
        $old = "$exe.old-$(Get-Date -Format yyyyMMddHHmmss)"
        if (Test-Path $exe) { Move-Item $exe $old }
        Busy { npm install -g --silent --no-audit --no-fund $package }
        if ($LASTEXITCODE -ne 0) {
            if (Test-Path $old) { Move-Item $old $exe }
            Fail 'npm could not install globally.'
        }
    }

    # The daily update follows the same channel.
    try { free-context update channel $Channel | Out-Null } catch {}

    if ($mode -eq 'server') {
        # A "server only" install is meant to be reached from elsewhere (Claude.ai, mobile).
        free-context remote on
        free-context embeddings
        Step 'Done. Start the team server with: free-context server'
        Step 'To open it to the network: --host 0.0.0.0 --tls-cert <file> --tls-key <file>'
    } else {
        Step 'Plugging Free-Context into your agents'
        if ($mode -eq 'client') {
            # Given as a variable: an argument can be read in the list of processes.
            # Releases before 0.7.0 only know the option.
            if ((cmd /c 'free-context --help 2>&1') -match 'FREE_CONTEXT_TOKEN') {
                $before = $env:FREE_CONTEXT_TOKEN
                $env:FREE_CONTEXT_TOKEN = $Token
                try { free-context install --connect $Connect } finally { $env:FREE_CONTEXT_TOKEN = $before }
            } else { free-context install --connect $Connect --token $Token }
        }
        else { free-context install }
    }
} finally {
    Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
