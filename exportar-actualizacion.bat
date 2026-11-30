@echo off
setlocal
cd /d "%~dp0"

echo.
echo  Qrys.Mail — exportar paquete de actualizacion
echo  ==============================================
echo.
echo  1. Completo (codigo + SQL + templates, sin data/.env)
echo  2. Solo cambios desde el ultimo export  ^(actualizar-cambios.bat^)
echo  3. Solo cambios + ZIP
echo  4. Completo + ZIP
echo  5. Reiniciar referencia y exportar completo + ZIP
echo.
set /p OPCION="Elija opcion [1-5, Enter=4]: "
if "%OPCION%"=="" set OPCION=4

if "%OPCION%"=="1" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\exportar-actualizacion.ps1"
) else if "%OPCION%"=="2" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\exportar-actualizacion.ps1" -SoloCambios
) else if "%OPCION%"=="3" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\exportar-actualizacion.ps1" -SoloCambios -Zip
) else if "%OPCION%"=="4" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\exportar-actualizacion.ps1" -Zip
) else if "%OPCION%"=="5" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\exportar-actualizacion.ps1" -ReiniciarBaseline -Zip
) else (
  echo Opcion invalida.
  exit /b 1
)

echo.
pause
