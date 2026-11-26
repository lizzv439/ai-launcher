# Prints one JSON object describing what is installed: uninstall entries,
# MSIX packages, Start-menu shortcuts and command-line tools on PATH.
param([string]$Clis = '')

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$keys = @(
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
)
$uninstall = @(Get-ItemProperty $keys | Where-Object { $_.DisplayName } | ForEach-Object {
  [pscustomobject]@{ n = [string]$_.DisplayName; pub = [string]$_.Publisher; loc = [string]$_.InstallLocation; icon = [string]$_.DisplayIcon }
})

$appx = @(Get-AppxPackage | Where-Object { -not $_.IsFramework -and $_.SignatureKind -ne 'System' } | ForEach-Object {
  [pscustomobject]@{ name = [string]$_.Name; pfn = [string]$_.PackageFamilyName; loc = [string]$_.InstallLocation }
})

$shell = New-Object -ComObject WScript.Shell
$dirs = @("$env:APPDATA\Microsoft\Windows\Start Menu\Programs", "$env:ProgramData\Microsoft\Windows\Start Menu\Programs")
$lnk = @(foreach ($d in $dirs) {
  Get-ChildItem -LiteralPath $d -Recurse -Filter *.lnk | ForEach-Object {
    $t = $shell.CreateShortcut($_.FullName)
    [pscustomobject]@{ n = $_.BaseName; path = $_.FullName; target = [string]$t.TargetPath; args = [string]$t.Arguments }
  }
})

# Start-menu apps by display name; MSIX ones have an AppID of the form PackageFamilyName!AppId.
$start = @(Get-StartApps | Where-Object { $_.AppID -like '*!*' } | ForEach-Object {
  [pscustomobject]@{ n = [string]$_.Name; id = [string]$_.AppID }
})

$cli = @{}
foreach ($c in ($Clis -split ',' | Where-Object { $_ })) {
  $cmd = Get-Command $c -CommandType Application | Select-Object -First 1
  if ($cmd) { $cli[$c] = $cmd.Source }
}

[pscustomobject]@{ uninstall = $uninstall; appx = $appx; lnk = $lnk; start = $start; cli = $cli } | ConvertTo-Json -Depth 4 -Compress
