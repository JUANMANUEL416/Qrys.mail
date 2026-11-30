# Exporta paquete limpio para instalar Qrys.Mail en un cliente nuevo.
# Sin config, credenciales, logs ni datos de otros proyectos.
#
# Uso:
#   .\scripts\exportar-cliente-nuevo.ps1
#   .\scripts\exportar-cliente-nuevo.ps1 -NombreCliente "Clinica Norte"
#   .\scripts\exportar-cliente-nuevo.ps1 -ConModulos -Zip

param(
  [string]$NombreCliente = "",
  [string]$Destino = "",
  [switch]$ConModulos,
  [switch]$Zip
)

$ErrorActionPreference = "Stop"
$Raiz = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)

$Carpetas = @("src", "SQL", "templates", "scripts")
$ArchivosRaiz = @(
  "package.json",
  "package-lock.json",
  ".env.example",
  "README.md",
  "instalar.bat",
  "instalar-servicio.bat",
  "desinstalar-servicio.bat",
  "iniciar-servicio.bat",
  "detener-servicio.bat"
)

$ExcluirEnScripts = @(".export-baseline.json")

function NombreSeguro([string]$texto) {
  if (-not $texto) { return "" }
  $t = $texto.Trim() -replace '[\\/:*?"<>|]', "-"
  $t = $t -replace '\s+', "-"
  return $t.Trim("-")
}

function Copiar-Carpeta([string]$Rel, [string]$DestinoBase) {
  $origen = Join-Path $Raiz $Rel
  if (-not (Test-Path -LiteralPath $origen)) { return 0 }

  $dest = Join-Path $DestinoBase $Rel
  New-Item -ItemType Directory -Force -Path $dest | Out-Null

  $n = 0
  Get-ChildItem -LiteralPath $origen -Recurse -File -Force | ForEach-Object {
    $relInterno = $_.FullName.Substring($origen.Length).TrimStart("\", "/")
    $nombre = Split-Path -Leaf $relInterno
    if ($ExcluirEnScripts -contains $nombre) { return }

    $destFile = Join-Path $dest $relInterno
    $destDir = Split-Path -Parent $destFile
    if ($destDir -and -not (Test-Path -LiteralPath $destDir)) {
      New-Item -ItemType Directory -Force -Path $destDir | Out-Null
    }
    Copy-Item -LiteralPath $_.FullName -Destination $destFile -Force
    $script:n++
  }
  return $n
}

$clienteSlug = NombreSeguro $NombreCliente
$stamp = Get-Date -Format "yyyyMMdd-HHmm"

if (-not $Destino) {
  $carpeta = if ($clienteSlug) { "Qrys.Mail-$clienteSlug-$stamp" } else { "Qrys.Mail-cliente-nuevo-$stamp" }
  $Destino = Join-Path $Raiz "dist\$carpeta"
}

$Destino = [System.IO.Path]::GetFullPath($Destino)
if (Test-Path -LiteralPath $Destino) {
  Write-Host "ERROR: Ya existe la carpeta destino:" -ForegroundColor Red
  Write-Host "  $Destino"
  exit 1
}

New-Item -ItemType Directory -Force -Path $Destino | Out-Null

$copiados = New-Object System.Collections.Generic.List[string]
$total = 0

foreach ($dir in $Carpetas) {
  $total += Copiar-Carpeta $dir $Destino
  if (Test-Path -LiteralPath (Join-Path $Destino $dir)) {
    Get-ChildItem -LiteralPath (Join-Path $Destino $dir) -Recurse -File | ForEach-Object {
      $rel = $_.FullName.Substring($Destino.Length).TrimStart("\", "/").Replace("\", "/")
      $copiados.Add($rel) | Out-Null
    }
  }
}

foreach ($file in $ArchivosRaiz) {
  $origen = Join-Path $Raiz $file
  if (-not (Test-Path -LiteralPath $origen)) { continue }
  Copy-Item -LiteralPath $origen -Destination (Join-Path $Destino $file) -Force
  $copiados.Add($file) | Out-Null
  $total++
}

# tools/nssm: incluir nssm.exe si existe (evita descarga en cliente)
$nssmDir = Join-Path $Destino "tools\nssm"
New-Item -ItemType Directory -Force -Path $nssmDir | Out-Null
$nssmOrigen = Join-Path $Raiz "tools\nssm\nssm.exe"

if (-not (Test-Path -LiteralPath $nssmOrigen)) {
  Write-Host "NSSM no esta en tools\nssm\. Intentando descargarlo para incluirlo en el paquete..." -ForegroundColor Yellow
  $descargar = Join-Path $Raiz "scripts\descargar-nssm.ps1"
  if (Test-Path -LiteralPath $descargar) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File $descargar -Destino $nssmOrigen
  }
}

$leemeNssm = Join-Path $Raiz "tools\nssm\LEEME.txt"
if (Test-Path -LiteralPath $leemeNssm) {
  Copy-Item -LiteralPath $leemeNssm -Destination (Join-Path $nssmDir "LEEME.txt") -Force
  $copiados.Add("tools/nssm/LEEME.txt") | Out-Null
}

if (Test-Path -LiteralPath $nssmOrigen) {
  Copy-Item -LiteralPath $nssmOrigen -Destination (Join-Path $nssmDir "nssm.exe") -Force
  $copiados.Add("tools/nssm/nssm.exe") | Out-Null
  Write-Host "Incluido tools/nssm/nssm.exe (instalacion offline del servicio)." -ForegroundColor Green
} else {
  Set-Content -LiteralPath (Join-Path $nssmDir "LEEME.txt") -Encoding UTF8 -Value @"
NSSM no se incluyo en este paquete.
Opciones en el servidor del cliente:
  1. Ejecutar: powershell -File scripts\descargar-nssm.ps1 -Destino tools\nssm\nssm.exe
  2. Copiar manualmente win64\nssm.exe desde https://nssm.cc/download
  3. Volver a exportar desde desarrollo (cliente-nuevo.bat) con internet disponible
"@
  $copiados.Add("tools/nssm/LEEME.txt") | Out-Null
  Write-Host "AVISO: nssm.exe no incluido. El cliente necesitara internet o copia manual." -ForegroundColor Yellow
}

# Estructura data vacia para el cliente
$dataDir = Join-Path $Destino "data"
$logosDir = Join-Path $dataDir "logos"
New-Item -ItemType Directory -Force -Path $logosDir | Out-Null

$configEjemplo = Join-Path $Raiz "data\config.json.example"
$configDestino = Join-Path $dataDir "config.json.example"
if (Test-Path -LiteralPath $configEjemplo) {
  Copy-Item -LiteralPath $configEjemplo -Destination $configDestino -Force
} else {
  @'
{
  "version": 1,
  "admin": null,
  "sql": {
    "server": "",
    "port": 1433,
    "user": "",
    "password": "",
    "connectionTimeoutMs": 30000,
    "requestTimeoutMs": 300000,
    "encrypt": false,
    "trustServerCertificate": true
  },
  "tenants": []
}
'@ | Set-Content -LiteralPath $configDestino -Encoding UTF8
}

Set-Content -LiteralPath (Join-Path $logosDir ".gitkeep") -Value "" -Encoding UTF8
Set-Content -LiteralPath (Join-Path $dataDir "LEEME.txt") -Encoding UTF8 -Value @"
Esta carpeta se crea vacia en la instalacion del cliente.

NO copie aqui desde otro servidor:
  - config.json   (configuracion y credenciales del panel)
  - master.key    (llave de cifrado)
  - logos\        (logos de otros clientes)

El panel generara config.json al configurar SQL y tenants.
Los logos se suben desde: Panel -> Bases y correo -> Logo institucional.
"@

$copiados.Add("data/config.json.example") | Out-Null
$copiados.Add("data/LEEME.txt") | Out-Null
$copiados.Add("data/logos/.gitkeep") | Out-Null

# Carpetas vacias de runtime
foreach ($dir in @("logs", "tmp")) {
  New-Item -ItemType Directory -Force -Path (Join-Path $Destino $dir) | Out-Null
  Set-Content -LiteralPath (Join-Path $Destino "$dir\.gitkeep") -Value "" -Encoding UTF8
  $copiados.Add("$dir/.gitkeep") | Out-Null
}

if ($ConModulos) {
  $nmOrigen = Join-Path $Raiz "node_modules"
  if (-not (Test-Path -LiteralPath $nmOrigen)) {
    Write-Host "AVISO: No hay node_modules local. Ejecute npm ci --omit=dev antes de exportar." -ForegroundColor Yellow
  } else {
    Write-Host "Copiando node_modules (puede tardar varios minutos)..." -ForegroundColor DarkGray
    $nmDest = Join-Path $Destino "node_modules"
    robocopy $nmOrigen $nmDest /E /NFL /NDL /NJH /NJS /NC /NS /NP /XD ".cache" | Out-Null
    if ($LASTEXITCODE -ge 8) {
      Write-Host "ERROR al copiar node_modules." -ForegroundColor Red
      exit 1
    }
    $copiados.Add("node_modules/ (completo)") | Out-Null
  }
}

$tituloCliente = if ($NombreCliente) { $NombreCliente.Trim() } else { "(cliente nuevo)" }

$lineaModulos = if ($ConModulos) {
  "  node_modules/           - incluido para servidor sin internet"
} else {
  "  node_modules/           - ejecute npm en el servidor o exporte con -ConModulos"
}

$leeme = @"
Paquete de instalacion - Qrys.Mail
Cliente: $tituloCliente
Generado: $(Get-Date -Format "yyyy-MM-dd HH:mm:ss")

=== QUE INCLUYE ===
  Codigo fuente, SQL, plantillas, scripts de instalacion y servicio Windows.

=== QUE NO INCLUYE (a proposito) ===
  .env                    - se genera al ejecutar instalar.bat
  data/config.json        - configuracion del panel (SQL, tenants, SMTP)
  data/master.key         - llave de cifrado de otro servidor
  data/logos/*            - logos de otros clientes
  logs/, tmp/             - archivos temporales o de ejecucion
$lineaModulos

=== INSTALACION EN EL SERVIDOR DEL CLIENTE ===
  1. Copie esta carpeta completa, por ejemplo:
       C:\Servicios\Qrys.Mail

  2. Requisitos: Node.js 20 LTS (https://nodejs.org)

  3. Ejecute como administrador local (o acepte UAC cuando lo pida):
       instalar.bat

  4. Abra el panel y configure:
       http://127.0.0.1:4601
     - Usuario administrador (primer acceso)
     - SQL Server compartido
     - Base(s) del cliente, SMTP y correo de pruebas

  5. En SQL Server del cliente ejecute por cada base:
       SQL/FTR_MAIL_COLA.sql
       SQL/SPQ_FTR_MAIL_COLA.sql
     Y active: FTR_MAIL_MODO = 'MICROSERVICIO'

=== VERIFICACION ===
  node scripts\verificar-instalacion.js

Archivos exportados: $($copiados.Count)
"@

Set-Content -LiteralPath (Join-Path $Destino "LEEME.txt") -Value $leeme -Encoding UTF8

$manifest = @{
  tipo         = "cliente-nuevo"
  cliente      = $tituloCliente
  generadoEn   = (Get-Date).ToString("o")
  version      = (Get-Content (Join-Path $Raiz "package.json") -Raw | ConvertFrom-Json).version
  conModulos   = [bool]$ConModulos
  archivos     = @($copiados)
  excluido     = @(
    ".env",
    "data/config.json",
    "data/master.key",
    "data/logos/*",
    "data/preview-correo.html",
    "logs/*",
    "tmp/*",
    "node_modules/*"
  )
}
$manifest | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $Destino "MANIFEST.json") -Encoding UTF8

$zipPath = $null
if ($Zip) {
  $zipPath = "$Destino.zip"
  if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
  Write-Host "Creando ZIP..." -ForegroundColor DarkGray
  Compress-Archive -LiteralPath $Destino -DestinationPath $zipPath -Force
}

Write-Host ""
Write-Host "Paquete cliente nuevo listo." -ForegroundColor Green
Write-Host "  Cliente : $tituloCliente"
Write-Host "  Carpeta : $Destino"
if ($zipPath) { Write-Host "  ZIP     : $zipPath" }
Write-Host "  Modulos : $(if ($ConModulos) { 'incluidos' } else { 'no (npm install en servidor)' })"
Write-Host ""
Write-Host "Entregue la carpeta (o ZIP) al cliente y ejecute instalar.bat en el servidor."
Write-Host ""
