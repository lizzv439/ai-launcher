# Reads a JSON array of exe paths from -ListFile and prints {path: base64 PNG} at 128px.
param([string]$ListFile)

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Ico {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern uint PrivateExtractIcons(string file, int index, int cx, int cy, IntPtr[] icons, uint[] ids, uint n, uint flags);
  [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr h);
}
"@

$paths = Get-Content -LiteralPath $ListFile -Raw -Encoding UTF8 | ConvertFrom-Json
$out = @{}
foreach ($p in $paths) {
  $h = New-Object IntPtr[] 1
  $ids = New-Object uint32[] 1
  $n = [Ico]::PrivateExtractIcons($p, 0, 128, 128, $h, $ids, 1, 0)
  if ($n -lt 1 -or $h[0] -eq [IntPtr]::Zero) { continue }
  try {
    $bmp = [System.Drawing.Icon]::FromHandle($h[0]).ToBitmap()
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $out[$p] = [Convert]::ToBase64String($ms.ToArray())
  } finally {
    [void][Ico]::DestroyIcon($h[0])
  }
}
$out | ConvertTo-Json -Compress
