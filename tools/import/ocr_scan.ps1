# Windows OCR scanner for image-only PDFs / corpus images.
#
# WHY THIS EXISTS
#   pdf_inspect.py can tell you a PDF is IMAGE (no text layer), but then you need
#   OCR. This project has no tesseract binary and easyocr has no downloaded models,
#   so the only offline engine available is the one built into Windows
#   (Windows.Media.Ocr). That is driven through WinRT, which ONLY works from
#   Windows PowerShell 5.1 -- not PowerShell 7+ -- hence powershell.exe below.
#
# THE GBK TRAP (this file MUST stay pure ASCII -- verify byte count, do not trust)
#   PowerShell 5.1 reads a BOM-less .ps1 as GBK. A first version of this script
#   contained literal CJK marker text and died at PARSE time, producing no output
#   at all -- and the caller then read that silence as "0 images matched", which
#   was a completely false conclusion. If you must match CJK markers, build them
#   from code points ([char]0x53C2 + [char]0x8003 ...), never as literals.
#
# WHY FULL-TEXT MATCHING
#   An earlier version kept only the first few OCR lines per image and matched on
#   those; every "translation answer not found" conclusion from it was unreliable,
#   because the marker can sit further down the page. This version joins ALL lines
#   and strips spaces before matching. Stripping matters: Windows OCR inserts a
#   space between every pair of CJK characters, so a marker written as 4 adjacent
#   characters never matches the OCR text until the spaces are removed.
#
# USAGE
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/import/ocr_scan.ps1
#       -ImgDir <dir-of-images> -Out tmp/ocr_scan.txt
#
# OUTPUT (tab-separated, one line per image)
#   name <TAB> bytes <TAB> lineCount <TAB> markers(FANWEN/GAOFEN/YIWEN/ERR) <TAB> first 3 lines
#
# EXPECTED ACCURACY (measured 2026-10 on 126 CET-4 answer-key images)
#   Chinese: high. English: roughly 90-93% -- systematic confusions are
#   capital-I vs lowercase-l, letter-O vs zero vs "()", and full-width CJK
#   punctuation leaking into English sentences. Do NOT write English OCR results
#   straight into data files; review or post-correct them.
#
# ALSO LEARNED: 443 corpus images were assumed to be page scans. Most are 54x54
#   web icons. Filter by byte size (e.g. > 40000) before spending OCR time.
param([string]$ImgDir, [string]$Out)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, $type) {
  $m = $asTaskGeneric.MakeGenericMethod($type)
  $t = $m.Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result
}
[Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
$lang = New-Object Windows.Globalization.Language 'zh-Hans-CN'
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
if ($null -eq $engine) { throw 'no ocr engine' }
# markers built from code points so this file stays pure ASCII
$M_FW  = [string][char]0x53C2 + [char]0x8003 + [char]0x8303 + [char]0x6587
$M_YW  = [string][char]0x53C2 + [char]0x8003 + [char]0x8BD1 + [char]0x6587
$M_GF  = [string][char]0x9AD8 + [char]0x5206 + [char]0x8303 + [char]0x6587
$M_TY  = [string][char]0x9898 + [char]0x578B
$files = Get-ChildItem $ImgDir -File | Where-Object { $_.Length -gt 40000 } | Sort-Object Length -Descending
$rows = New-Object System.Collections.Generic.List[string]
foreach ($f in $files) {
  $stream = $null
  try {
    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($f.FullName)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $t = @($result.Lines | ForEach-Object { $_.Text })
    $flat = ($t -join '') -replace ' ', ''
    $tag = ''
    if ($flat -match $M_GF) { $tag += 'GAOFEN ' }
    if ($flat -match $M_FW) { $tag += 'FANWEN ' }
    if ($flat -match $M_YW) { $tag += 'YIWEN ' }
    $head = ($t | Select-Object -First 3) -join ' ~ '
    $rows.Add($f.Name + "`t" + $f.Length + "`t" + $t.Count + "`t" + $tag.Trim() + "`t" + $head)
  } catch {
    $rows.Add($f.Name + "`t" + $f.Length + "`tERR`t" + $_.Exception.Message)
  }
  if ($stream) { $stream.Dispose() }
}
$rows -join "`n" | Set-Content -Path $Out -Encoding UTF8
Write-Output ("done rows=" + $rows.Count)