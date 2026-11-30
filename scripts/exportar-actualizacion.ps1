# Exporta paquete de actualizacion para Qrys.Mail (sin data/.env del cliente).
#
# Uso:
#   .\scripts\exportar-actualizacion.ps1
#   .\scripts\exportar-actualizacion.ps1 -SoloCambios
#   .\scripts\exportar-actualizacion.ps1 -Zip
#   .\scripts\exportar-actualizacion.ps1 -ReiniciarBaseline

param(
  [string]$Destino = "",
  [switch]$SoloCambios,
  [switch]$Zip,
  [switch]$ReiniciarBaseline
)

$ErrorActionPreference = "Stop"
$Raiz = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$Baseline = Join-Path $Raiz "scripts\.export-baseline.json"

$IncluirCarpetas = @("src", "scripts", "SQL", "templates", "tools")
$IncluirArchivos = @(
  "package.json",
  "package-lock.json",
  ".env.example",
  "README.md",
  "instalar.bat",
  "instalar-servicio.bat",
  "desinstalar-servicio.bat",
  "iniciar-servicio.bat",
  "detener-servicio.bat",
  "cliente-nuevo.bat",
  "actualizar-cambios.bat",
  "exportar-actualizacion.bat",
  "aplicar-actualizacion.bat"
)

$ExcluirCarpetas = @("node_modules", "logs", "tmp", "data", "dist", ".git")
$ExcluirArchivos = @(".export-baseline.json")

function Test-ArchivoExportable([string]$Rel) {
  $nombre = Split-Path -Leaf $Rel
  if ($ExcluirArchivos -contains $nombre) { return $false }
  foreach ($part in $Rel.Split("/")) {
    if ($ExcluirCarpetas -contains $part) { return $false }
  }
  return $true
}

function Get-RelPath([string]$Full, [string]$Base) {
  $fullNorm = [System.IO.Path]::GetFullPath($Full)
  $baseNorm = [System.IO.Path]::GetFullPath($Base)
  if (-not $baseNorm.EndsWith([System.IO.Path]::DirectorySeparatorChar)) {
    $baseNorm += [System.IO.Path]::DirectorySeparatorChar
  }
  if ($fullNorm.StartsWith($baseNorm, [StringComparison]::OrdinalIgnoreCase)) {
    return $fullNorm.Substring($baseNorm.Length).Replace("\", "/")
  }
  return $Full.Replace("\", "/")
}

function Read-BaselineMap([string]$Path) {
  $map = @{}
  if (-not (Test-Path -LiteralPath $Path)) { return $map }
  $raw = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
  if (-not $raw.archivos) { return $map }
  $raw.archivos.PSObject.Properties | ForEach-Object {
    $map[$_.Name] = @{
      lastWriteUtc = $_.Value.lastWriteUtc
      length       = [int64]$_.Value.length
    }
  }
  return $map
}

function Get-FileFingerprint([string]$Path) {
  $item = Get-Item -LiteralPath $Path -Force
  return @{
    lastWriteUtc = $item.LastWriteTimeUtc.ToString("o")
    length       = $item.Length
  }
}

function Get-ProyectoSnapshot {
  $map = @{}
  foreach ($dir in $IncluirCarpetas) {
    $baseDir = Join-Path $Raiz $dir
    if (-not (Test-Path -LiteralPath $baseDir)) { continue }
    Get-ChildItem -LiteralPath $baseDir -Recurse -File -Force | ForEach-Object {
      $rel = Get-RelPath $_.FullName $Raiz
      if (-not (Test-ArchivoExportable $rel)) { return }
      $map[$rel] = Get-FileFingerprint $_.FullName
    }
  }
  foreach ($file in $IncluirArchivos) {
    $full = Join-Path $Raiz $file
    if (-not (Test-Path -LiteralPath $full)) { continue }
    $rel = Get-RelPath $full $Raiz
    $map[$rel] = Get-FileFingerprint $full
  }
  $configEjemplo = Join-Path $Raiz "data\config.json.example"
  if (Test-Path -LiteralPath $configEjemplo) {
    $rel = Get-RelPath $configEjemplo $Raiz
    $map[$rel] = Get-FileFingerprint $configEjemplo
  }
  return $map
}

function Test-Cambio($rel, $actual, $baselineMap) {
  if (-not $baselineMap.ContainsKey($rel)) { return $true }
  $prev = $baselineMap[$rel]
  return ($prev.lastWriteUtc -ne $actual.lastWriteUtc) -or ([int64]$prev.length -ne [int64]$actual.length)
}

$actual = Get-ProyectoSnapshot
$baselineMap = Read-BaselineMap $Baseline

if ($ReiniciarBaseline) {
  $baselineMap = @{}
}

if (-not $Destino) {
  $stamp = Get-Date -Format "yyyyMMdd-HHmm"
  $suffix = if ($SoloCambios) { "cambios" } else { "completo" }
  $Destino = Join-Path $Raiz "dist\actualizacion-$suffix-$stamp"
}

$Destino = [System.IO.Path]::GetFullPath($Destino)
New-Item -ItemType Directory -Force -Path $Destino | Out-Null

$copiados = New-Object System.Collections.Generic.List[string]
$omitidos = New-Object System.Collections.Generic.List[string]

foreach ($entry in $actual.GetEnumerator()) {
  $rel = $entry.Key
  if ($SoloCambios -and -not (Test-Cambio $rel $entry.Value $baselineMap)) {
    $omitidos.Add($rel) | Out-Null
    continue
  }

  $origen = Join-Path $Raiz ($rel -replace "/", [System.IO.Path]::DirectorySeparatorChar)
  $destinoArchivo = Join-Path $Destino ($rel -replace "/", [System.IO.Path]::DirectorySeparatorChar)
  $destinoDir = Split-Path -Parent $destinoArchivo
  if ($destinoDir -and -not (Test-Path -LiteralPath $destinoDir)) {
    New-Item -ItemType Directory -Force -Path $destinoDir | Out-Null
  }
  Copy-Item -LiteralPath $origen -Destination $destinoArchivo -Force
  $copiados.Add($rel) | Out-Null
}

$manifest = @{
  generadoEn = (Get-Date).ToString("o")
  modo       = if ($SoloCambios) { "solo-cambios" } else { "completo" }
  version    = (Get-Content (Join-Path $Raiz "package.json") -Raw | ConvertFrom-Json).version
  archivos   = $copiados
  omitidos   = $omitidos
}

$manifest | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $Destino "MANIFEST.json") -Encoding UTF8

$leeme = @"
Paquete de actualizacion — Qrys.Mail
Generado: $(Get-Date -Format "yyyy-MM-dd HH:mm:ss")
Modo: $(if ($SoloCambios) { "solo archivos modificados desde el ultimo export" } else { "estructura completa (sin datos del cliente)" })

NO incluye (conservar en el servidor):
  - data\config.json, data\master.key, data\logos\
  - .env
  - logs\, tmp\, node_modules\

Como aplicar en el servidor del cliente:
  1. Detener servicio: detener-servicio.bat (Administrador) o net stop QrysMail
  2. Copiar esta carpeta al servidor
  3. Desde ESTA carpeta ejecutar:
       aplicar-actualizacion.bat C:\Qrys.Mail
     (ruta real de la instalacion)
  4. Ejecutar en SQL Server del cliente (si hay cambios):
       SQL\SPQ_FTR_MAIL_COLA.sql
  5. Verificar: node scripts\verificar-instalacion.js
  6. Panel: http://127.0.0.1:4601

Archivos en este paquete: $($copiados.Count)
"@

Set-Content -LiteralPath (Join-Path $Destino "LEEME.txt") -Value $leeme -Encoding UTF8

@{
  actualizadoEn = (Get-Date).ToString("o")
  archivos      = $actual
} | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $Baseline -Encoding UTF8

$zipPath = $null
if ($Zip -and $copiados.Count -gt 0) {
  $zipPath = "$Destino.zip"
  if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
  Compress-Archive -LiteralPath $Destino -DestinationPath $zipPath -Force
}

Write-Host ""
Write-Host "Exportacion lista." -ForegroundColor Green
Write-Host "  Carpeta : $Destino"
if ($zipPath) { Write-Host "  ZIP     : $zipPath" }
Write-Host "  Modo    : $(if ($SoloCambios) { 'solo cambios' } else { 'completo' })"
Write-Host "  Copiados: $($copiados.Count)"
if ($SoloCambios) { Write-Host "  Sin cambios: $($omitidos.Count)" -ForegroundColor DarkGray }
Write-Host ""

if ($SoloCambios -and $copiados.Count -eq 0) {
  Write-Host "No hay archivos nuevos o modificados." -ForegroundColor Yellow
  exit 0
}

if ($copiados.Count -le 30) {
  $copiados | ForEach-Object { Write-Host "  + $_" }
} else {
  $copiados | Select-Object -First 25 | ForEach-Object { Write-Host "  + $_" }
  Write-Host "  ... y $($copiados.Count - 25) mas (MANIFEST.json)" -ForegroundColor DarkGray
}
