# haruchi installer for Windows. Works on a computer without Node.
#   irm https://raw.githubusercontent.com/Mode1221/haruchi/main/install.ps1 | iex
# If Node 22.13+ is already installed it is used as is. Otherwise a private copy of Node is
# downloaded from nodejs.org into ~\.haruchi\node (no admin rights, nothing else on the system changes).
# Messages are ASCII only so that Windows PowerShell 5.1 reads this file correctly in any encoding.

function Install-Haruchi {
  param([string[]]$Rest)
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $repo = 'Mode1221/haruchi'
  $nodeLine = 'latest-v24.x'
  $data = Join-Path $HOME '.haruchi'
  $own = Join-Path $data 'node'
  $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
  if (-not (Test-Path $tar)) { throw 'tar.exe was not found. Windows 10 (1803) or later is required.' }

  # Is this node.exe new enough (22.13+)?
  function Test-Node([string]$exe) {
    if (-not $exe -or -not (Test-Path $exe)) { return $false }
    try {
      & $exe -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)" 2>$null
      return ($LASTEXITCODE -eq 0)
    } catch { return $false }
  }

  $node = $null
  if (-not $env:HARUCHI_OWN_NODE) {   # HARUCHI_OWN_NODE=1 skips the system Node (used by the automated checks)
    $found = Get-Command node -ErrorAction SilentlyContinue
    if ($found -and (Test-Node $found.Source)) { $node = $found.Source }
  }
  if (-not $node -and (Test-Node (Join-Path $own 'node.exe'))) { $node = Join-Path $own 'node.exe' }

  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('haruchi-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  try {
    if (-not $node) {
      $arch = 'x64'
      if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { $arch = 'arm64' }
      Write-Host "Node 22.13+ not found. Downloading a private copy into $own ..."
      $sums = (Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/$nodeLine/SHASUMS256.txt").Content
      if ($sums -is [byte[]]) { $sums = [Text.Encoding]::ASCII.GetString($sums) }
      $line = ($sums -split "`n") | Where-Object { $_ -match "^[0-9a-f]{64}\s+node-v[0-9.]+-win-$arch\.zip\s*$" } | Select-Object -First 1
      if (-not $line) { throw 'Could not find the Node download for this computer.' }
      $parts = $line.Trim() -split '\s+'
      $zip = Join-Path $tmp $parts[1]
      Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/$nodeLine/$($parts[1])" -OutFile $zip
      # .NET directly: Get-FileHash is missing when Windows PowerShell is started from inside PowerShell 7.
      $sha = [Security.Cryptography.SHA256]::Create()
      $stream = [IO.File]::OpenRead($zip)
      try { $got = -join ($sha.ComputeHash($stream) | ForEach-Object { $_.ToString('x2') }) } finally { $stream.Dispose(); $sha.Dispose() }
      if ($got -ne $parts[0]) { throw 'The Node download is damaged (checksum mismatch). Please try again.' }
      if (Test-Path $own) { Remove-Item -Recurse -Force $own }
      New-Item -ItemType Directory -Force -Path $own | Out-Null
      & $tar -xf $zip -C $own --strip-components=1
      if ($LASTEXITCODE -ne 0) { throw 'Could not unpack Node.' }
      $node = Join-Path $own 'node.exe'
      if (-not (Test-Node $node)) { throw 'The downloaded Node does not run on this computer.' }
    }
    Write-Host "Using Node: $node"

    $tgz = Join-Path $tmp 'app.tgz'
    $src = Join-Path $tmp 'app'
    New-Item -ItemType Directory -Force -Path $src | Out-Null
    # If HARUCHI_FROM holds a 40-character commit id, fetch that commit (used by the automated checks). Otherwise main.
    $ref = 'refs/heads/main'
    if ($env:HARUCHI_FROM -match '^[0-9a-f]{40}$') { $ref = $env:HARUCHI_FROM }
    Invoke-WebRequest -UseBasicParsing "https://codeload.github.com/$repo/tar.gz/$ref" -OutFile $tgz
    & $tar -xzf $tgz -C $src --strip-components=1
    if ($LASTEXITCODE -ne 0) { throw 'Could not unpack haruchi.' }

    & $node --no-warnings (Join-Path $src 'bin\haruchi.mjs') install @Rest
    if ($LASTEXITCODE -ne 0) { throw "haruchi install failed (exit code $LASTEXITCODE)." }
  } finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  }
}

Install-Haruchi -Rest $args
