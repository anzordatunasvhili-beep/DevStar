# Draws office.ico, the icon of Dev Star Office: the OfficeLogo of office/src/shared/logos.tsx
# (a dark tile, three sheets of paper fanned out, Dev Star's star). Run it again after changing
# that logo:  powershell -ExecutionPolicy Bypass -File app\office-icon.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

function Get-Colour([string]$hex, [int]$alpha = 255) {
  $c = [System.Drawing.ColorTranslator]::FromHtml($hex)
  [System.Drawing.Color]::FromArgb($alpha, $c.R, $c.G, $c.B)
}

function New-RoundRect([single]$x, [single]$y, [single]$w, [single]$h, [single]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = 2 * $r
  $p.AddArc($x, $y, $d, $d, 180, 90)
  $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  $p
}

function New-Point([single]$x, [single]$y) { New-Object System.Drawing.PointF($x, $y) }

# The logo at n × n pixels, drawn on the logo's own 48 × 48 grid.
function New-Logo([int]$n) {
  $bmp = New-Object System.Drawing.Bitmap($n, $n, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.ScaleTransform($n / 48.0, $n / 48.0)

  $tile = New-RoundRect 0 0 48 48 12
  $g.FillPath((New-Object System.Drawing.Drawing2D.LinearGradientBrush((New-Point 0 0), (New-Point 48 48), (Get-Colour '#30343c'), (Get-Colour '#0d0f13'))), $tile)
  # The shine over the top half.
  $g.SetClip($tile)
  $g.FillRectangle((New-Object System.Drawing.Drawing2D.LinearGradientBrush((New-Point 0 -0.01), (New-Point 0 24), (Get-Colour '#ffffff' 56), (Get-Colour '#ffffff' 0))), 0, 0, 48, 24)
  $g.ResetClip()

  # The red and the blue sheet, turned about (24, 38).
  foreach ($sheet in @(@(-16, 13, '#ef4f47'), @(14, 21, '#2f7cf6'))) {
    $state = $g.Save()
    $g.TranslateTransform(24, 38)
    $g.RotateTransform($sheet[0])
    $g.TranslateTransform(-24, -38)
    $g.FillPath((New-Object System.Drawing.SolidBrush (Get-Colour $sheet[2])), (New-RoundRect $sheet[1] 14 14 19 2.4))
    $g.Restore($state)
  }
  $g.FillPath((New-Object System.Drawing.SolidBrush (Get-Colour '#1fb36c')), (New-RoundRect 17 12.5 14 19 2.4))
  $pen = New-Object System.Drawing.Pen((Get-Colour '#ffffff' 217), 1.5)
  $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $g.DrawLine($pen, [single]20, [single]18.5, [single]28, [single]18.5)
  $g.DrawLine($pen, [single]20, [single]22, [single]28, [single]22)
  $g.DrawLine($pen, [single]20, [single]25.5, [single]25, [single]25.5)

  # The star: the logo's four quadratic curves, as cubic ones.
  $star = New-Object System.Drawing.Drawing2D.GraphicsPath
  $star.AddBezier((New-Point 37 6.5), (New-Point 37.4667 8.9), (New-Point 38.9 10.3333), (New-Point 41.3 10.8))
  $star.AddBezier((New-Point 41.3 10.8), (New-Point 38.9 11.2667), (New-Point 37.4667 12.7), (New-Point 37 15.1))
  $star.AddBezier((New-Point 37 15.1), (New-Point 36.5333 12.7), (New-Point 35.1 11.2667), (New-Point 32.7 10.8))
  $star.AddBezier((New-Point 32.7 10.8), (New-Point 35.1 10.3333), (New-Point 36.5333 8.9), (New-Point 37 6.5))
  $star.CloseFigure()
  $g.FillPath((New-Object System.Drawing.SolidBrush (Get-Colour '#facc15')), $star)
  $g.Dispose()
  $bmp
}

# An icon image as Windows has always read them: the colours bottom up, then the mask.
function Get-Dib($bmp) {
  $n = $bmp.Width
  $data = $bmp.LockBits((New-Object System.Drawing.Rectangle(0, 0, $n, $n)), [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $px = New-Object byte[] ($n * $n * 4)
  [System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $px, 0, $px.Length)
  $bmp.UnlockBits($data)
  $maskRow = [int]([Math]::Ceiling($n / 32.0) * 4)
  $mask = New-Object byte[] ($maskRow * $n)
  for ($y = 0; $y -lt $n; $y++) {
    for ($x = 0; $x -lt $n; $x++) {
      if ($px[($y * $n + $x) * 4 + 3] -eq 0) {
        $i = ($n - 1 - $y) * $maskRow + [int][Math]::Floor($x / 8)
        $mask[$i] = $mask[$i] -bor (0x80 -shr ($x % 8))
      }
    }
  }
  $ms = New-Object System.IO.MemoryStream
  $w = New-Object System.IO.BinaryWriter($ms)
  foreach ($v in @(40, $n, (2 * $n))) { $w.Write([int]$v) }
  $w.Write([int16]1)
  $w.Write([int16]32)
  foreach ($v in @(0, ($px.Length + $mask.Length), 0, 0, 0, 0)) { $w.Write([int]$v) }
  for ($y = $n - 1; $y -ge 0; $y--) { $w.Write($px, $y * $n * 4, $n * 4) }
  $w.Write($mask)
  $w.Flush()
  , $ms.ToArray()
}

$sizes = @(16, 20, 24, 32, 40, 48, 64, 256)
$images = New-Object 'System.Collections.Generic.List[byte[]]'
foreach ($n in $sizes) {
  $bmp = New-Logo $n
  if ($n -ge 256) {
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $images.Add($ms.ToArray())
    if ($args.Count -gt 0) { $bmp.Save($args[0], [System.Drawing.Imaging.ImageFormat]::Png) }
  }
  else { $images.Add([byte[]](Get-Dib $bmp)) }
  $bmp.Dispose()
}

$out = New-Object System.IO.MemoryStream
$w = New-Object System.IO.BinaryWriter($out)
$w.Write([int16]0)
$w.Write([int16]1)
$w.Write([int16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $side = if ($sizes[$i] -ge 256) { 0 } else { $sizes[$i] }
  $w.Write([byte]$side)
  $w.Write([byte]$side)
  $w.Write([byte]0)
  $w.Write([byte]0)
  $w.Write([int16]1)
  $w.Write([int16]32)
  $w.Write([int]$images[$i].Length)
  $w.Write([int]$offset)
  $offset += $images[$i].Length
}
foreach ($img in $images) { $w.Write($img) }
$w.Flush()
[System.IO.File]::WriteAllBytes("$PSScriptRoot\office.ico", $out.ToArray())
"office.ico: $($sizes.Count) sizes, $($out.Length) bytes"
