# Photo Studio: download (or update) and start, in one line. In Command Prompt or PowerShell:
#
#   powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/granterogers/photo-studio/main/install.ps1 | iex"
#
# (Inside PowerShell the short form also works: irm https://raw.githubusercontent.com/granterogers/photo-studio/main/install.ps1 | iex)
#
# What it does: downloads the latest release ZIP from GitHub into a "Photo Studio" folder in the folder
# you run it from, and starts it. No shortcuts, nothing registered with Windows, no administrator rights.
# To update, run it again from the same place. Your photos and settings live in
# %LOCALAPPDATA%\Photo Studio and are never touched by this script.
#
# Options: $env:PHOTO_STUDIO_DIR = the folder to put "Photo Studio" in (default: the current folder);
#          $env:PHOTO_STUDIO_TARGET = the app folder itself (used by in-app updates; overrides _DIR);
#          $env:PHOTO_STUDIO_ZIP = a local ZIP to use instead of downloading (in-app updates, testing);
#          $env:PHOTO_STUDIO_TAG = the version that ZIP holds (default: 'local');
#          $env:PHOTO_STUDIO_NO_START = '1' to skip starting it.

& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue' # the progress bar makes downloads many times slower
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $repo = 'granterogers/photo-studio'
  $parent = if ($env:PHOTO_STUDIO_DIR) { $env:PHOTO_STUDIO_DIR } else { (Get-Location).ProviderPath }
  # PowerShell opened as administrator starts in C:\Windows\System32: use the user folder instead.
  if ($parent.StartsWith($env:SystemRoot, [StringComparison]::OrdinalIgnoreCase)) { $parent = $HOME }
  $dest = Join-Path $parent 'Photo Studio'
  if ($env:PHOTO_STUDIO_TARGET) {
    $dest = $env:PHOTO_STUDIO_TARGET.TrimEnd('\')
    $parent = Split-Path $dest -Parent
  }
  $exe = Join-Path $dest 'Photo Studio.exe'
  $versionFile = Join-Path $dest 'version.txt'

  function Say($text, $colour = 'Gray') { Write-Host $text -ForegroundColor $colour }

  # Which version, and where from
  if ($env:PHOTO_STUDIO_ZIP) {
    $tag = if ($env:PHOTO_STUDIO_TAG) { $env:PHOTO_STUDIO_TAG } else { 'local' }
    $zipSource = (Resolve-Path $env:PHOTO_STUDIO_ZIP).Path
  } else {
    Say 'Photo Studio: looking for the latest version...'
    try {
      $release = Invoke-RestMethod "https://api.github.com/repos/$repo/releases/latest" -Headers @{ 'User-Agent' = 'photo-studio-install' }
    } catch {
      Say 'No version of Photo Studio has been published yet.' Yellow
      Say "Publish one at https://github.com/$repo/releases (Draft a new release), wait about 15 minutes, and run this again." Yellow
      return
    }
    $asset = $release.assets | Where-Object { $_.name -like 'Photo-Studio-Windows*.zip' } | Select-Object -First 1
    if (-not $asset) {
      Say "Version $($release.tag_name) is still being built. Wait a few minutes and run this again." Yellow
      return
    }
    $tag = $release.tag_name
  }

  $current = if (Test-Path $versionFile) { (Get-Content $versionFile -Raw).Trim() } else { '' }
  if ($current -eq $tag -and $tag -ne 'local' -and (Test-Path $exe)) {
    Say "Photo Studio $tag is up to date." Green
  } else {
    $running = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($dest, [StringComparison]::OrdinalIgnoreCase) }
    if ($running) {
      Say 'Photo Studio is running. Quit it first: right-click its icon by the clock, then Quit Photo Studio. Then run this again.' Yellow
      return
    }

    New-Item -ItemType Directory -Force $parent | Out-Null
    $work = Join-Path $parent ".photo-studio-download"
    if (Test-Path $work) { Remove-Item $work -Recurse -Force }
    New-Item -ItemType Directory $work | Out-Null
    try {
      $zip = Join-Path $work 'Photo-Studio-Windows.zip'
      if ($env:PHOTO_STUDIO_ZIP) {
        Copy-Item $zipSource $zip
      } else {
        Say "Downloading Photo Studio $tag ($([math]::Round($asset.size / 1MB)) MB)..."
        Invoke-WebRequest $asset.browser_download_url -OutFile $zip -UseBasicParsing
      }

      Say 'Unpacking...'
      $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
      if (Test-Path $tar) { & $tar -xf $zip -C $work; if ($LASTEXITCODE) { throw 'Could not unpack the download.' } }
      else { Expand-Archive $zip -DestinationPath $work -Force }
      $unpacked = Join-Path $work 'Photo Studio'
      if (-not (Test-Path (Join-Path $unpacked 'Photo Studio.exe'))) { throw 'The download does not contain Photo Studio.exe.' }
      Get-ChildItem $unpacked -Recurse -File | Unblock-File
      Set-Content (Join-Path $unpacked 'version.txt') $tag

      # Swap in the new folder (the old one is only removed once the new one is in place).
      $old = "$dest.old"
      if (Test-Path $old) { Remove-Item $old -Recurse -Force }
      if (Test-Path $dest) { Rename-Item $dest $old }
      Move-Item $unpacked $dest
      if (Test-Path $old) { Remove-Item $old -Recurse -Force }
    } finally {
      if (Test-Path $work) { Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }
    }

    Say "Photo Studio $tag is ready in: $dest" Green
    Say 'Next time, open that folder and double-click Photo Studio.exe.'
  }

  if ($env:PHOTO_STUDIO_NO_START -ne '1') {
    Say 'Starting Photo Studio. It opens in your browser at http://localhost:8080.'
    Start-Process $exe -WorkingDirectory $dest
  }
}
