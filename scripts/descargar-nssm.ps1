# Descarga nssm.exe para instalacion offline del servicio Windows.
# Uso: powershell -File scripts\descargar-nssm.ps1 -Destino "tools\nssm\nssm.exe"

param(
  [Parameter(Mandatory = $true)]
  [string]$Destino
)

$ErrorActionPreference = "Stop"

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13

$destinoFull = [System.IO.Path]::GetFullPath($Destino)
$destinoDir = Split-Path -Parent $destinoFull
if ($destinoDir -and -not (Test-Path -LiteralPath $destinoDir)) {
  New-Item -ItemType Directory -Force -Path $destinoDir | Out-Null
}

$urls = @(
  "https://nssm.cc/release/nssm-2.24.zip",
  "https://github.com/kirillkovalenko/nssm/releases/download/2.24/nssm-2.24.zip"
)

$zip = Join-Path $env:TEMP "nssm-2.24-$([Guid]::NewGuid().ToString('N')).zip"
$dir = Join-Path $env:TEMP "nssm-2.24-$([Guid]::NewGuid().ToString('N'))"

function Expand-NssmZip {
  param([string]$ZipPath, [string]$WorkDir)

  if (Test-Path -LiteralPath $WorkDir) { Remove-Item -LiteralPath $WorkDir -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null
  Expand-Archive -LiteralPath $ZipPath -DestinationPath $WorkDir -Force

  $candidatos = @(
    (Join-Path $WorkDir "nssm-2.24\win64\nssm.exe"),
    (Join-Path $WorkDir "win64\nssm.exe"),
    (Get-ChildItem -LiteralPath $WorkDir -Recurse -Filter "nssm.exe" -ErrorAction SilentlyContinue |
      Where-Object { $_.FullName -match "\\win64\\" } |
      Select-Object -First 1 -ExpandProperty FullName)
  )

  foreach ($c in $candidatos) {
    if ($c -and (Test-Path -LiteralPath $c)) { return $c }
  }

  throw "El ZIP de NSSM no contiene win64/nssm.exe"
}

function Download-WithCurl([string]$Url, [string]$OutFile) {
  $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
  if (-not $curl) { return $false }
  & curl.exe -fsSL --tlsv1.2 --retry 2 --connect-timeout 20 -o $OutFile $Url
  return ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $OutFile) -and (Get-Item -LiteralPath $OutFile).Length -gt 1000)
}

function Download-WithWebRequest([string]$Url, [string]$OutFile) {
  Invoke-WebRequest -Uri $Url -OutFile $OutFile -UseBasicParsing -TimeoutSec 60
  return (Test-Path -LiteralPath $OutFile) -and ((Get-Item -LiteralPath $OutFile).Length -gt 1000)
}

$ultimoError = $null

foreach ($url in $urls) {
  try {
    Write-Host "Intentando: $url"

    if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }

    $ok = $false
    if (Download-WithCurl $url $zip) { $ok = $true }
    if (-not $ok) { $ok = Download-WithWebRequest $url $zip }

    if (-not $ok) { throw "Descarga vacia o incompleta" }

    $nssmOrigen = Expand-NssmZip -ZipPath $zip -WorkDir $dir
    Copy-Item -LiteralPath $nssmOrigen -Destination $destinoFull -Force

    if (-not (Test-Path -LiteralPath $destinoFull)) { throw "No se copio nssm.exe" }

    Write-Host "NSSM listo en: $destinoFull"
    exit 0
  } catch {
    $ultimoError = $_.Exception.Message
    Write-Host "Fallo: $ultimoError" -ForegroundColor Yellow
  } finally {
    if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue }
  }
}

Write-Host ""
Write-Host "ERROR: No se pudo descargar NSSM." -ForegroundColor Red
Write-Host "Ultimo error: $ultimoError"
Write-Host ""
Write-Host "Solucion manual:"
Write-Host "  1. Desde un PC con internet, descargue nssm-2.24.zip de https://nssm.cc/download"
Write-Host "  2. Extraiga win64\nssm.exe"
Write-Host "  3. Copielo en: $destinoFull"
Write-Host ""
exit 1
