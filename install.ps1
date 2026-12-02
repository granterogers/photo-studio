# Photo Studio: download (or update) and start, in one line. In PowerShell:
#
#   irm https://raw.githubusercontent.com/granterogers/photo-studio/main/install.ps1 | iex
#
# What it does: downloads the latest release ZIP from GitHub, unpacks it to
# %LOCALAPPDATA%\Programs\Photo Studio, adds Photo Studio to the Start menu and the desktop, and starts
# it. Nothing is registered with Windows and no administrator rights are needed. Run it again to update.
# Your photos and settings live in %LOCALAPPDATA%\Photo Studio and are never touched by this script.
#
# For testing: $env:PHOTO_STUDIO_ZIP = a local ZIP to use instead of downloading;
#              $env:PHOTO_STUDIO_NO_START = '1' to skip starting it.

& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue' # the progress bar makes downloads many times slower
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $repo = 'granterogers/photo-studio'
  $parent = Join-Path $env:LOCALAPPDATA 'Programs'
  $dest = Join-Path $parent 'Photo Studio'
  $exe = Join-Path $dest 'Photo Studio.exe'
  $versionFile = Join-Path $dest 'version.txt'

  function Say($text, $colour = 'Gray') { Write-Host $text -ForegroundColor $colour }

  # Which version, and where from
  if ($env:PHOTO_STUDIO_ZIP) {
    $tag = 'local'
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

    # Start menu and desktop shortcuts
    $shell = New-Object -ComObject WScript.Shell
    foreach ($dir in @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop'))) {
      if (-not $dir) { continue }
      $link = $shell.CreateShortcut((Join-Path $dir 'Photo Studio.lnk'))
      $link.TargetPath = $exe
      $link.WorkingDirectory = $dest
      $link.Description = 'Photo Studio'
      $link.Save()
    }
    Say "Photo Studio $tag is ready in $dest (also in the Start menu and on the desktop)." Green
  }

  if ($env:PHOTO_STUDIO_NO_START -ne '1') {
    Say 'Starting Photo Studio. It opens in your browser at http://localhost:8080.'
    Start-Process $exe -WorkingDirectory $dest
  }
}
