# Photo Studio: download (or update) and start, in one line. In Command Prompt or PowerShell:
#
#   powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/granterogers/photo-studio/main/install.ps1 | iex"
#
# (Inside PowerShell the short form also works: irm https://raw.githubusercontent.com/granterogers/photo-studio/main/install.ps1 | iex)
#
# What it does: downloads Photo Studio.exe (the whole app in one file) into a "Photo Studio" folder in the
# folder you run it from, and starts it. Photo Studio keeps your photos and settings in a "Photo Studio
# Data" folder next to the exe. No shortcuts, nothing registered with Windows, no administrator rights.
# Run it again to update (Photo Studio also updates itself: Settings -> Updates).
#
# A "Photo Studio" folder from before the single file (the app as many files) is tidied up: the old app
# files go, and Photo Studio.exe takes their place. Your photos are moved by Photo Studio itself when it
# starts.
#
# Options: $env:PHOTO_STUDIO_DIR = the folder to put "Photo Studio" in (default: the current folder);
#          $env:PHOTO_STUDIO_EXE = a local Photo-Studio.exe to use instead of downloading (testing);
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
  $exe = Join-Path $dest 'Photo Studio.exe'

  function Say($text, $colour = 'Gray') { Write-Host $text -ForegroundColor $colour }

  if ($env:PHOTO_STUDIO_EXE) {
    $source = (Resolve-Path $env:PHOTO_STUDIO_EXE).Path
    $tag = 'local'
  } else {
    Say 'Photo Studio: looking for the latest version...'
    try {
      $release = Invoke-RestMethod "https://api.github.com/repos/$repo/releases/latest" -Headers @{ 'User-Agent' = 'photo-studio-install' }
    } catch {
      Say 'No version of Photo Studio has been published yet.' Yellow
      return
    }
    $asset = $release.assets | Where-Object { $_.name -like 'Photo-Studio*.exe' } | Select-Object -First 1
    if (-not $asset) {
      Say "Version $($release.tag_name) is still being built. Wait a few minutes and run this again." Yellow
      return
    }
    $tag = $release.tag_name
  }

  $current = if (Test-Path $exe) { (Get-Item $exe).VersionInfo.ProductVersion } else { '' }
  $old = Test-Path (Join-Path $dest 'resources') # the app as a folder of files, from before the single file
  if (-not $old -and $current -and "v$current" -eq $tag) {
    Say "Photo Studio $tag is up to date." Green
  } else {
    if ($old) {
      $running = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($dest, [StringComparison]::OrdinalIgnoreCase) }
      if ($running) {
        Say 'Photo Studio is running. Quit it first: right-click its icon by the clock, then Quit Photo Studio. Then run this again.' Yellow
        return
      }
    }
    New-Item -ItemType Directory -Force $dest | Out-Null
    $new = Join-Path $dest 'Photo Studio.exe.download'
    try {
      if ($env:PHOTO_STUDIO_EXE) {
        Copy-Item $source $new
      } else {
        Say "Downloading Photo Studio $tag ($([math]::Round($asset.size / 1MB)) MB)..."
        Invoke-WebRequest $asset.browser_download_url -OutFile $new -UseBasicParsing
      }
      Unblock-File $new
      if ($old) {
        # Everything in the folder is the old app (photos never lived here), except a data folder.
        Get-ChildItem $dest -Force | Where-Object { $_.Name -notin 'Photo Studio Data', 'Photo Studio.exe.download' } | Remove-Item -Recurse -Force
      }
      # Replacing Photo Studio.exe is fine even while Photo Studio runs: it runs from Photo Studio Data.
      Move-Item $new $exe -Force
    } finally {
      if (Test-Path $new) { Remove-Item $new -Force -ErrorAction SilentlyContinue }
    }
    Say "Photo Studio $tag is ready: $exe" Green
    Say 'Next time, double-click Photo Studio.exe in that folder. Your photos are kept next to it, in Photo Studio Data.'
  }

  if ($env:PHOTO_STUDIO_NO_START -ne '1') {
    Say 'Starting Photo Studio...'
    Start-Process $exe -WorkingDirectory $dest
  }
}
