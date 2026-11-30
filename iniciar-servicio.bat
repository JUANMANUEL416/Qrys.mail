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

net start "%SERVICE_NAME%"
if errorlevel 1 (
  echo ERROR al iniciar. Revise logs en logs\
  pause
  exit /b 1
)

echo Servicio iniciado. Panel: http://127.0.0.1:4601
pause
