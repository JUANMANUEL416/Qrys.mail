@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

set "SERVICE_NAME=QrysMail"
set "NSSM_DIR=%~dp0tools\nssm"
set "NSSM_EXE=%NSSM_DIR%\nssm.exe"

echo.
echo  Qrys.Mail — registrar servicio de Windows
echo  ========================================
echo.

net session >nul 2>&1
if errorlevel 1 (
  echo ERROR: Ejecute este archivo como Administrador.
  echo        Clic derecho ^> Ejecutar como administrador
  echo.
  pause
  exit /b 1
)

where node >nul 2>&1
if errorlevel 1 (
  echo ERROR: Node.js no esta en el PATH.
  echo        Instale Node.js 20 LTS desde https://nodejs.org
  pause
  exit /b 1
)

for /f "delims=" %%N in ('where node 2^>nul') do set "NODE_EXE=%%N"
for /f "delims=" %%I in ('node -p "process.versions.node.split('.')[0]"') do set "NODE_MAJOR=%%I"
if %NODE_MAJOR% LSS 20 (
  echo ERROR: Se requiere Node.js 20 o superior. Detectado: 
  node -v
  pause
  exit /b 1
)

if not exist "%NSSM_EXE%" (
  echo NSSM no encontrado en tools\nssm\
  echo Intentando descarga ^(TLS 1.2 + respaldo curl^)...
  if not exist "%NSSM_DIR%" mkdir "%NSSM_DIR%"
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\descargar-nssm.ps1" -Destino "%NSSM_EXE%"
  if errorlevel 1 (
    echo.
    echo ERROR: No se pudo obtener NSSM automaticamente.
    echo.
    echo Solucion rapida en el cliente:
    echo   1. En un PC con internet: ejecute scripts\descargar-nssm.ps1
    echo      o descargue nssm-2.24.zip de https://nssm.cc/download
    echo   2. Copie win64\nssm.exe a:
    echo        %NSSM_EXE%
    echo   3. Vuelva a ejecutar instalar-servicio.bat
    echo.
    echo Si exporto con cliente-nuevo.bat desde desarrollo, incluya tools\nssm\nssm.exe
    echo en el paquete para evitar descargas en el servidor del cliente.
    echo.
    pause
    exit /b 1
  )
  echo NSSM listo.
)

set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" set "APP_DIR=%APP_DIR:~0,-1%"
set "APP_SCRIPT=%APP_DIR%\src\index.js"
set "LOG_DIR=%APP_DIR%\logs"

if not exist "%APP_SCRIPT%" (
  echo ERROR: No se encuentra src\index.js en %APP_DIR%
  pause
  exit /b 1
)

if not exist "%LOG_DIR%" mkdir "%LOG_DIR%"

sc query "%SERVICE_NAME%" >nul 2>&1
if errorlevel 1 (
  echo Instalando servicio "%SERVICE_NAME%"...
  "%NSSM_EXE%" install "%SERVICE_NAME%" "%NODE_EXE%" "%APP_SCRIPT%"
  if errorlevel 1 (
    echo ERROR al instalar el servicio.
    pause
    exit /b 1
  )
) else (
  echo Actualizando servicio existente "%SERVICE_NAME%"...
  net stop "%SERVICE_NAME%" >nul 2>&1
  "%NSSM_EXE%" set "%SERVICE_NAME%" Application "%NODE_EXE%"
  "%NSSM_EXE%" set "%SERVICE_NAME%" AppParameters "%APP_SCRIPT%"
)

"%NSSM_EXE%" set "%SERVICE_NAME%" AppDirectory "%APP_DIR%"
"%NSSM_EXE%" set "%SERVICE_NAME%" DisplayName "Qrys.Mail - Notificacion DIAN"
"%NSSM_EXE%" set "%SERVICE_NAME%" Description "Microservicio de envio de correos de documentos electronicos DIAN (Qrystalos)"
"%NSSM_EXE%" set "%SERVICE_NAME%" Start SERVICE_AUTO_START
"%NSSM_EXE%" set "%SERVICE_NAME%" AppStdout "%LOG_DIR%\service-stdout.log"
"%NSSM_EXE%" set "%SERVICE_NAME%" AppStderr "%LOG_DIR%\service-stderr.log"
"%NSSM_EXE%" set "%SERVICE_NAME%" AppStdoutCreationDisposition 4
"%NSSM_EXE%" set "%SERVICE_NAME%" AppStderrCreationDisposition 4
"%NSSM_EXE%" set "%SERVICE_NAME%" AppRotateFiles 1
"%NSSM_EXE%" set "%SERVICE_NAME%" AppRotateBytes 10485760

echo.
echo Servicio configurado.
echo   Nombre   : %SERVICE_NAME%
echo   Node     : %NODE_EXE%
echo   Carpeta  : %APP_DIR%
echo   Logs     : %LOG_DIR%
echo.
echo Iniciando servicio...
net start "%SERVICE_NAME%"
if errorlevel 1 (
  echo.
  echo AVISO: El servicio no arranco. Revise logs en %LOG_DIR%
  echo        Ejecute: node scripts\verificar-instalacion.js
  pause
  exit /b 1
)

echo.
echo Servicio QrysMail en ejecucion.
echo Panel: http://127.0.0.1:4601
echo.
pause
