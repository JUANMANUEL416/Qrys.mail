@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

echo.
echo  Qrys.Mail — exportar ACTUALIZACION (solo cambios)
echo  =================================================
echo.

set "ZIP=S"
set /p ZIP="Crear ZIP? [S/N, Enter=S]: "
if /I "!ZIP!"=="N" set "INCL_ZIP="
if /I not "!ZIP!"=="N" set "INCL_ZIP=-Zip"

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\exportar-actualizacion.ps1" -SoloCambios %INCL_ZIP%
pause
exit /b %ERRORLEVEL%
