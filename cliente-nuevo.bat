@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

echo.
echo  Qrys.Mail — exportar paquete para CLIENTE NUEVO
echo  ================================================
echo.
echo  Genera una carpeta limpia lista para copiar al servidor del cliente.
echo  NO incluye: .env, config.json, master.key, logos, logs ni datos de otros clientes.
echo.

set "NOMBRE="
set /p NOMBRE="Nombre del cliente (opcional, ej. Clinica Norte): "

echo.
echo  Incluir node_modules para servidor SIN internet?
echo  (Si tiene internet, deje en N y npm install correra en instalar.bat)
echo.
set "MODULOS=N"
set /p MODULOS="Incluir node_modules? [S/N, Enter=N]: "
if /I "!MODULOS!"=="S" set "INCL_MOD=-ConModulos"

echo.
set "ZIP=N"
set /p ZIP="Crear archivo ZIP ademas de la carpeta? [S/N, Enter=N]: "
if /I "!ZIP!"=="S" set "INCL_ZIP=-Zip"

set "ARGS="
if defined NOMBRE set "ARGS=-NombreCliente \"!NOMBRE!\""

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\exportar-cliente-nuevo.ps1" %ARGS% %INCL_MOD% %INCL_ZIP%
set "RC=%ERRORLEVEL%"

echo.
if %RC% NEQ 0 (
  echo ERROR en la exportacion.
) else (
  echo Revise la carpeta en dist\ y el archivo LEEME.txt incluido.
)
echo.
pause
exit /b %RC%
