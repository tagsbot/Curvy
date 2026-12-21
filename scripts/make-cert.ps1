<#
    make-cert.ps1 - create Curvy's own code signing certificate.

    Run this ONCE, on your own Windows PC, in PowerShell.
    It creates two files in the folder you choose:

      curvy-signing.pfx   your private key. NEVER share this, never put
                          it in the repository, never upload it anywhere.
      curvy-public.cer    the public half. This is what your members
                          install so Windows recognises your signature.

    Usage:
      powershell -ExecutionPolicy Bypass -File make-cert.ps1
      powershell -ExecutionPolicy Bypass -File make-cert.ps1 -Publisher "Nisar Ahmed" -Years 5
#>

param(
  [string]$Publisher = "Curvy Browser",
  [string]$OutDir    = "$env:USERPROFILE\curvy-signing",
  [int]$Years        = 5
)

$ErrorActionPreference = "Stop"

Write-Host ""
Write-Host "Creating a code signing certificate for: $Publisher" -ForegroundColor Cyan
Write-Host ""

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$cert = New-SelfSignedCertificate `
  -Type CodeSigningCert `
  -Subject "CN=$Publisher, O=$Publisher" `
  -FriendlyName "$Publisher code signing" `
  -CertStoreLocation "Cert:\CurrentUser\My" `
  -KeyAlgorithm RSA `
  -KeyLength 3072 `
  -HashAlgorithm SHA256 `
  -KeyExportPolicy Exportable `
  -KeyUsage DigitalSignature `
  -NotAfter (Get-Date).AddYears($Years)

Write-Host "Certificate created." -ForegroundColor Green
Write-Host "  Thumbprint: $($cert.Thumbprint)"
Write-Host "  Valid until: $($cert.NotAfter)"
Write-Host ""
Write-Host "Choose a password for the private key file." -ForegroundColor Yellow
Write-Host "Write it down somewhere safe - it cannot be recovered."
$pw = Read-Host -AsSecureString "Password"

$pfx = Join-Path $OutDir "curvy-signing.pfx"
$cer = Join-Path $OutDir "curvy-public.cer"

Export-PfxCertificate -Cert $cert -FilePath $pfx -Password $pw | Out-Null
Export-Certificate  -Cert $cert -FilePath $cer | Out-Null

Write-Host ""
Write-Host "Done." -ForegroundColor Green
Write-Host "  Private key : $pfx"
Write-Host "      ^ keep this on this PC only. Back it up offline, not online."
Write-Host "  Public cert : $cer"
Write-Host "      ^ this is the file you give to your members."
Write-Host ""
Write-Host "Next: build or download a Curvy release, then run" -ForegroundColor Cyan
Write-Host "  powershell -ExecutionPolicy Bypass -File sign.ps1 -Exe <path to Curvy-x.y.z-x64.exe>"
Write-Host ""
Write-Host "Keep the thumbprint noted - sign.ps1 can use it instead of the .pfx:"
Write-Host "  $($cert.Thumbprint)"
