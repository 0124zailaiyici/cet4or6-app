# Reset WeChat DevTools compile / directory-index caches.
#
# WHEN YOU NEED THIS
#   After moving or renaming a page directory, DevTools keeps compiling the OLD page
#   list and reports:
#     [ WXML compile error] ENOENT: no such file or directory,
#     open '<project>/miniprogram/pages/<old path>.wxml'
#   The path no longer exists anywhere in the source, but it is still recorded in
#   DevTools' own fileCache.cfg. The "Clear Cache" menu item does not always drop it;
#   the cache directories have to be deleted directly.
#
# USAGE
#   powershell -File tools/reset-devtools-cache.ps1 -WhatIf   # dry run, show only
#   powershell -File tools/reset-devtools-cache.ps1 -CloseDevTools   # quit it, then clean
#   powershell -File tools/reset-devtools-cache.ps1           # clean (DevTools must be closed)
#
# IMPORTANT
#   Fully EXIT WeChat DevTools first. While it runs, the cache lives in memory and is
#   written back on exit, which would undo the deletion. -CloseDevTools does that step
#   for you: it quits DevTools, waits for every process to go, and only then deletes.
#   Without the switch the script refuses to run while DevTools is up.
#
# NOTE
#   This file is deliberately ASCII-only. Windows PowerShell 5.1 reads a BOM-less
#   .ps1 as ANSI/GBK, which mangles non-ASCII text and breaks parsing.

param(
  [switch]$WhatIf,
  [switch]$CloseDevTools
)

$ErrorActionPreference = 'Stop'

# ---- 1. locate the User Data directory ----
# "WeChat DevTools" written with char codes so this file stays pure ASCII.
$cn = -join ([char]0x5FAE, [char]0x4FE1, [char]0x5F00, [char]0x53D1, [char]0x8005, [char]0x5DE5, [char]0x5177)
$roots = @(
  (Join-Path $env:LOCALAPPDATA "$cn\User Data"),
  (Join-Path $env:APPDATA "$cn\User Data")
)
$ud = $roots | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $ud) {
  Write-Host "Could not find the DevTools User Data directory." -ForegroundColor Red
  Write-Host "Looked in:" -ForegroundColor Red
  $roots | ForEach-Object { Write-Host "  $_" -ForegroundColor Red }
  exit 1
}
Write-Host "User Data: $ud" -ForegroundColor Cyan

# ---- 2. DevTools must not be running (or be quit first) ----
function Get-DevToolsProcesses {
  # The IDE itself is "wechatdevtools". The Chinese-named process is the launcher
  # stub; it stays resident with no window and does not hold the cache, so only
  # count it when it actually has a window.
  @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $_.ProcessName -match 'wechatdevtools' -or ($_.ProcessName -eq $cn -and $_.MainWindowTitle)
  })
}

$running = Get-DevToolsProcesses
if ($running.Count -gt 0) {
  if (-not $CloseDevTools) {
    Write-Host ''
    Write-Host "WeChat DevTools is still running ($($running.Count) process(es))." -ForegroundColor Yellow
    Write-Host "Fully EXIT it first (quit the process, not just the window), then re-run." -ForegroundColor Yellow
    Write-Host "Otherwise it writes the stale cache back on exit and this does nothing." -ForegroundColor Yellow
    Write-Host "Or pass -CloseDevTools to let this script quit it for you." -ForegroundColor Yellow
    exit 1
  }

  Write-Host "Closing WeChat DevTools ($($running.Count) process(es))..." -ForegroundColor Yellow
  # Ask the main window to close - same as the user clicking the X. No force-kill:
  # a hard kill could drop unsaved work in the built-in editor.
  foreach ($p in $running) { try { [void]$p.CloseMainWindow() } catch { } }

  for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Seconds 1
    if ((Get-DevToolsProcesses).Count -eq 0) { break }
  }
  $still = Get-DevToolsProcesses
  if ($still.Count -gt 0) {
    Write-Host ''
    Write-Host "  DevTools did not exit ($($still.Count) process(es) left)." -ForegroundColor Red
    Write-Host "  It may be showing a confirmation dialog. Quit it manually, then re-run." -ForegroundColor Red
    Write-Host "  Nothing was deleted, so the cache is still intact." -ForegroundColor Red
    exit 1
  }
  Write-Host "  DevTools is fully closed." -ForegroundColor Green
}

# ---- 3. delete the caches ----
# dirCache          one fileCache.cfg per project, holds the directory index  <-- the culprit
# WeappCompileCache compiled output
# requireCache      module dependency graph
$targets = @('WeappCache\dirCache', 'WeappCache\WeappCompileCache', 'WeappCache\requireCache')

# The IDE extension keeps its own Chromium HTTP cache, which can also hold a stale
# directory listing. Pure response cache, safe to drop.
$extTargets = @(
  'Default\Storage\ext\*\*\Cache',
  'Default\Storage\ext\*\*\Code Cache'
)

$totalFiles = 0
$totalDirs = 0
foreach ($prof in (Get-ChildItem $ud -Directory)) {
  $full = @()
  foreach ($t in $targets) { $full += (Join-Path $prof.FullName $t) }
  foreach ($t in $extTargets) { $full += (Get-Item (Join-Path $prof.FullName $t) -ErrorAction SilentlyContinue) }

  foreach ($f in $full) {
    if (-not $f -or -not (Test-Path $f)) { continue }
    $rel = $f.FullName.Replace($prof.FullName, '').TrimStart('\')
    $files = @(Get-ChildItem $f -Recurse -File -ErrorAction SilentlyContinue)
    if ($WhatIf) {
      Write-Host ("  would delete {0,4} file(s)  {1}\{2}" -f $files.Count, $prof.Name, $rel)
    } else {
      Remove-Item $f -Recurse -Force -ErrorAction SilentlyContinue
      if (Test-Path $f) {
        Write-Host ("  FAILED (locked?)  {0}\{1}" -f $prof.Name, $rel) -ForegroundColor Red
      } else {
        Write-Host ("  deleted {0,4} file(s)  {1}\{2}" -f $files.Count, $prof.Name, $rel) -ForegroundColor Green
      }
      $totalFiles += $files.Count
      $totalDirs++
    }
  }
}

Write-Host ''

# ---- 4. drop the persisted window state ----
# DevTools persists its Redux window state to WeappLocalData\localstorage_<hash>.json,
# and that blob embeds a SNAPSHOT OF THE PROJECT'S FILE MANIFEST. After a directory
# move it keeps serving the old page list, which is what actually produces the ENOENT.
# hash_key_map_2.json maps hash -> storage key, so the right file can be found exactly.
# Only the IDE's own layout state is lost (panel widths, open panels), never app data.
$staleState = 0
foreach ($prof in (Get-ChildItem $ud -Directory)) {
  $ld = Join-Path $prof.FullName 'WeappLocalData'
  $mapFile = Join-Path $ld 'hash_key_map_2.json'
  if (-not (Test-Path $mapFile)) { continue }
  try { $map = Get-Content $mapFile -Raw | ConvertFrom-Json } catch { continue }

  foreach ($prop in $map.PSObject.Properties) {
    if ($prop.Value -ne 'reduxPersist:window') { continue }
    $target = Join-Path $ld ("localstorage_{0}.json" -f $prop.Name)
    if (-not (Test-Path $target)) { continue }
    $size = (Get-Item $target).Length
    if ($WhatIf) {
      Write-Host ("  would delete {0,7:N1} KB  {1}\WeappLocalData\localstorage_{2}.json  (reduxPersist:window)" -f ($size / 1KB), $prof.Name, $prop.Name)
    } else {
      Remove-Item $target -Force -ErrorAction SilentlyContinue
      Write-Host ("  deleted {0,7:N1} KB  {1}\WeappLocalData\localstorage_{2}.json  (reduxPersist:window)" -f ($size / 1KB), $prof.Name, $prop.Name) -ForegroundColor Green
      $staleState++
    }
  }
}

Write-Host ''
if ($WhatIf) {
  Write-Host "Dry run only, nothing was changed. Drop -WhatIf to apply." -ForegroundColor Cyan
} elseif ($totalDirs -eq 0 -and $staleState -eq 0) {
  Write-Host "No cache directories found to clean." -ForegroundColor Yellow
} else {
  Write-Host "Done: $totalDirs cache dir(s) / $totalFiles file(s) removed, $staleState window state(s) reset." -ForegroundColor Green
  Write-Host "Reopen WeChat DevTools and compile; the caches rebuild automatically." -ForegroundColor Green
}
