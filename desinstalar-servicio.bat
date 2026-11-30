@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "SERVICE_NAME=QrysMail"

echo.
echo  Qrys.Mail — desinstalar servicio de Windows
echo  =============================================
echo.

net session >nul 2>&1
if errorlevel 1 (
  echo ERROR: Ejecute como Administrador.
  pause
  exit /b 1
)

set "NSSM_EXE=%~dp0tools\nssm\nssm.exe"

sc query "%SERVICE_NAME%" >nul 2>&1
if errorlevel 1 (
  echo El servicio "%SERVICE_NAME%" no esta instalado.
  pause
  exit /b 0
)

echo Deteniendo servicio...
net stop "%SERVICE_NAME%" >nul 2>&1

if exist "%NSSM_EXE%" (
  "%NSSM_EXE%" remove "%SERVICE_NAME%" confirm
) else (
  sc delete "%SERVICE_NAME%"
)

if errorlevel 1 (
  echo ERROR al eliminar el servicio.
  pause
  exit /b 1
)

echo.
echo Servicio "%SERVICE_NAME%" eliminado.
echo Los archivos de la aplicacion se conservan en:
echo   %~dp0
echo.
pause
