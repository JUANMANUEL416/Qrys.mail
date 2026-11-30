@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "SERVICE_NAME=QrysMail"

net session >nul 2>&1
if errorlevel 1 (
  echo ERROR: Ejecute como Administrador para controlar el servicio.
  pause
  exit /b 1
)

net stop "%SERVICE_NAME%"
if errorlevel 1 (
  echo ERROR al detener el servicio.
  pause
  exit /b 1
)

echo Servicio detenido.
pause
