# Photo Studio: installs a downloaded update. Started by Photo Studio as it quits (Settings -> Updates ->
# Update and restart, or Quit with an update ready). Waits for Photo Studio to close, then lets install.ps1
# (copied next to this script) swap the app folder in place from the downloaded ZIP. The old folder is only
# removed once the new one is in place, so a failed update leaves Photo Studio as it was. Your photos and
# settings live in %LOCALAPPDATA%\Photo Studio and are not touched.
param(
  [int]$AppPid,
  [string]$Target,
  [string]$Zip,
  [string]$Tag,
  [string]$Restart = '0',
  [string]$Log
)

if ($Log) { Start-Transcript -Path $Log -Append | Out-Null }
try {
  Write-Host "Updating Photo Studio in $Target to $Tag"
  if ($AppPid) { Wait-Process -Id $AppPid -Timeout 120 -ErrorAction SilentlyContinue }
  # The server, worker and database run from the app folder too: wait for them to stop.
  for ($i = 0; $i -lt 90; $i++) {
    $left = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($Target, [StringComparison]::OrdinalIgnoreCase) }
    if (-not $left) { break }
    Start-Sleep -Seconds 1
  }
  $env:PHOTO_STUDIO_TARGET = $Target
  $env:PHOTO_STUDIO_ZIP = $Zip
  $env:PHOTO_STUDIO_TAG = $Tag
  $env:PHOTO_STUDIO_NO_START = '1'
  & (Join-Path $PSScriptRoot 'install.ps1')
  Remove-Item $Zip -Force -ErrorAction SilentlyContinue
} catch {
  Write-Host "Update failed: $_"
} finally {
  $exe = Join-Path $Target 'Photo Studio.exe'
  if ($Restart -eq '1' -and (Test-Path $exe)) { Start-Process $exe -WorkingDirectory $Target }
  if ($Log) { Stop-Transcript | Out-Null }
}
