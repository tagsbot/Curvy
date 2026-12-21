<#
    sign.ps1 - sign a Curvy installer with your own certificate.

    Run this on the PC that holds the private key, after downloading
    the release .exe from GitHub (or after building it locally).

    Usage:
      powershell -ExecutionPolicy Bypass -File sign.ps1 -Exe "C:\Downloads\Curvy-1.5.0-x64.exe"
      powershell -ExecutionPolicy Bypass -File sign.ps1 -Exe ".\dist\*.exe" -Thumbprint ABC123...

    With -Thumbprint it signs straight from the Windows certificate
    store, so the .pfx file never has to be unlocked or copied.
#>

param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [string]$Pfx = "$env:USERPROFILE\curvy-signing\curvy-signing.pfx",
  [string]$Thumbprint = "",
  [string]$TimestampUrl = "http://timestamp.digicert.com",
  [string]$Description = "Curvy Browser"
)

$ErrorActionPreference = "Stop"

function Find-SignTool {
  $roots = @("${env:ProgramFiles(x86)}\Windows Kits\10\bin", "${env:ProgramFiles}\Windows Kits\10\bin")
  foreach ($root in $roots) {
    if (-not (Test-Path $root)) { continue }
    $found = Get-ChildItem -Path $root -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue |
             Where-Object { $_.FullName -match '\\x64\\' } |
             Sort-Object FullName -Descending | Select-Object -First 1
    if ($found) { return $found.FullName }
  }
  return $null
}

$signtool = Find-SignTool
if (-not $signtool) {
  Write-Host "signtool.exe was not found." -ForegroundColor Red
  Write-Host "Install the Windows SDK (the 'Windows SDK Signing Tools' component is enough):"
  Write-Host "  https://developer.microsoft.com/windows/downloads/windows-sdk/"
  exit 1
}
Write-Host "Using $signtool" -ForegroundColor DarkGray

$files = Get-ChildItem -Path $Exe -ErrorAction Stop
if (-not $files) { Write-Host "No file matched $Exe" -ForegroundColor Red; exit 1 }

foreach ($f in $files) {
  Write-Host ""
  Write-Host "Signing $($f.Name)" -ForegroundColor Cyan

  if ($Thumbprint) {
    & $signtool sign /sha1 $Thumbprint /fd SHA256 /tr $TimestampUrl /td SHA256 `
                     /d $Description $f.FullName
  } else {
    if (-not (Test-Path $Pfx)) {
      Write-Host "No certificate found at $Pfx - run make-cert.ps1 first." -ForegroundColor Red
      exit 1
    }
    $pw  = Read-Host -AsSecureString "Password for the signing key"
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($pw)
    try {
      $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto($ptr)
      & $signtool sign /f $Pfx /p $plain /fd SHA256 /tr $TimestampUrl /td SHA256 `
                       /d $Description $f.FullName
    } finally {
      [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
      $plain = $null
    }
  }

  if ($LASTEXITCODE -ne 0) { Write-Host "Signing failed." -ForegroundColor Red; exit $LASTEXITCODE }
  & $signtool verify /pa /v $f.FullName | Select-Object -Last 6
}

Write-Host ""
Write-Host "Signed. Hand this file to your members together with curvy-public.cer." -ForegroundColor Green
