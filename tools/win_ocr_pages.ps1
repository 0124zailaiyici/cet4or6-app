# OCR every PNG in a directory with the Windows built-in OCR engine.
#
# WHY THIS EXISTS
#   Some 解析 PDFs in answer_keys/ are pure scans. On this machine no other offline
#   OCR is available: easyocr has no models and cannot download them, tesseract is
#   not installed, and faster-whisper has no cached model. Windows.Media.Ocr is the
#   only engine that works without network.
#
# IMPORTANT LIMITATION - read before using the output
#   Only the zh-Hans-CN recogniser is installed (no en-US language pack), so Latin
#   text comes out with systematic damage: l<->I and 0<->o confusion, spurious
#   spaces inside words, and dropped characters. Measured on 2023.06 set 1 against
#   the project's own clean vocabulary:
#       shipped transcripts      damaged words  0.57% - 2.07%
#       this OCR output          damaged words  1.18% - 8.33%
#   Examples: lsland, lnstalled, burlding, scrence, apologued, economc, sesslon,
#   "m ayor", "playe r", and "based on" -> "b on" (data loss, not layout).
#   That output was therefore REJECTED for 2023061 - see 数据缺失清单.md.
#   Use tools/check_transcript_quality.js to judge any candidate before shipping it.
#
# This file MUST stay pure ASCII: Windows PowerShell 5.1 reads a BOM-less .ps1 as GBK,
# and WinRT interop requires Windows PowerShell (Desktop), not PowerShell 7.
#
# USAGE
#   & .\tools\win_ocr_pages.ps1 -Dir tmp\ocr_pages -OutDir tmp\ocr_out
param(
  [string]$Dir    = 'tmp\ocr_pages',
  [string]$OutDir = 'tmp\ocr_out',
  [string]$Lang   = 'zh-Hans-CN'
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  })[0]

function Await($op, $type) {
  $m = $asTaskGeneric.MakeGenericMethod($type)
  $t = $m.Invoke($null, @($op))
  $t.Wait(-1) | Out-Null
  $t.Result
}

[Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null

$langObj = New-Object Windows.Globalization.Language $Lang
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($langObj)
if ($null -eq $engine) {
  Write-Output ('no OCR engine for ' + $Lang + '; available:')
  foreach ($l in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) {
    Write-Output ('  ' + $l.LanguageTag)
  }
  throw ('TryCreateFromLanguage returned null for ' + $Lang)
}

$root = Join-Path $PSScriptRoot '..'
$srcDir = Join-Path $root $Dir
$dstDir = Join-Path $root $OutDir
New-Item -ItemType Directory -Force -Path $dstDir | Out-Null

$sw = [System.Diagnostics.Stopwatch]::StartNew()
$files = Get-ChildItem $srcDir -Filter '*.png' | Sort-Object Name
foreach ($f in $files) {
  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($f.FullName)) ([Windows.Storage.StorageFile])
  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $lines = @($result.Lines | ForEach-Object { $_.Text })
  $lines -join "`n" | Set-Content -Path (Join-Path $dstDir ($f.BaseName + '.txt')) -Encoding UTF8
  $stream.Dispose()
  Write-Output ("{0}  lines={1} chars={2}  elapsed={3:n0}s" -f $f.BaseName, $lines.Count, (($lines -join '').Length), $sw.Elapsed.TotalSeconds)
}
Write-Output ("DONE {0} page(s) in {1:n0}s" -f $files.Count, $sw.Elapsed.TotalSeconds)
