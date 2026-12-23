param(
  [Parameter(Mandatory = $true)]
  [string]$ImagePath,
  [int]$MaxSide = 2600
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName System.Drawing

$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() |
  Where-Object {
    $_.Name -eq 'AsTask' -and
    $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  } | Select-Object -First 1)

if ($null -eq $asTaskGeneric) {
  throw 'Cannot locate WindowsRuntime AsTask helper.'
}

function Await-WinRt {
  param($Operation, [Type]$ResultType)
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $task = $asTask.Invoke($null, @($Operation))
  $task.Wait(-1) | Out-Null
  if ($task.IsFaulted) {
    throw $task.Exception.GetBaseException()
  }
  return $task.Result
}

$resolved = [System.IO.Path]::GetFullPath($ImagePath)
if (-not (Test-Path -LiteralPath $resolved)) {
  throw "Image not found: $resolved"
}

# Windows OCR performs best when the short side is at least ~1000 px and the
# image is not enormous. Resize only when necessary, and keep the original file
# untouched.
$tempFile = $null
try {
  $bitmapForSize = [System.Drawing.Image]::FromFile($resolved)
  try {
    $w = $bitmapForSize.Width
    $h = $bitmapForSize.Height
    $longSide = [Math]::Max($w, $h)
    $shortSide = [Math]::Min($w, $h)
    $needsShrink = $longSide -gt $MaxSide
    $needsGrow = $shortSide -lt 900 -and $longSide -lt 2200
    if ($needsShrink -or $needsGrow) {
      $ratio = if ($needsShrink) { $MaxSide / $longSide } else { [Math]::Min(1.7, 1200 / [double]$shortSide) }
      $newW = [int]([Math]::Round($w * $ratio))
      $newH = [int]([Math]::Round($h * $ratio))
      $bmp = New-Object System.Drawing.Bitmap($newW, $newH)
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      try {
        $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
        $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $g.DrawImage($bitmapForSize, 0, 0, $newW, $newH)
        $tempFile = Join-Path ([System.IO.Path]::GetTempPath()) ("beiduofen-ocr-" + [guid]::NewGuid().ToString('N') + '.png')
        $bmp.Save($tempFile, [System.Drawing.Imaging.ImageFormat]::Png)
      } finally {
        $g.Dispose()
        $bmp.Dispose()
      }
      $resolved = $tempFile
    }
  } finally {
    $bitmapForSize.Dispose()
  }

  $file = Await-WinRt ([Windows.Storage.StorageFile]::GetFileFromPathAsync($resolved)) ([Windows.Storage.StorageFile])
  $stream = Await-WinRt ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  try {
    $decoder = Await-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $softwareBitmap = Await-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  } finally {
    $stream.Dispose()
  }

  $engine = $null
  foreach ($tag in @('zh-Hans-CN', 'zh-Hans', 'en-US')) {
    try {
      $language = New-Object Windows.Globalization.Language($tag)
      $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($language)
      if ($null -ne $engine) { break }
    } catch { }
  }
  if ($null -eq $engine) {
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  }
  if ($null -eq $engine) {
    throw 'No Windows OCR recognizer is installed.'
  }

  $ocrResult = Await-WinRt ($engine.RecognizeAsync($softwareBitmap)) ([Windows.Media.Ocr.OcrResult])
  $lines = @()
  foreach ($line in $ocrResult.Lines) {
    $lines += $line.Text
  }
  $payload = [ordered]@{
    ok = $true
    provider = 'windows-ocr'
    language = $engine.RecognizerLanguage.LanguageTag
    lines = $lines
    text = ($lines -join "`n")
  }
  $payload | ConvertTo-Json -Depth 5 -Compress
} finally {
  if ($tempFile -and (Test-Path -LiteralPath $tempFile)) {
    Remove-Item -LiteralPath $tempFile -Force -ErrorAction SilentlyContinue
  }
}
