@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

set "SERVICE_NAME=QrysMail"
set "ORIGEN=%~dp0"
set "DESTINO=%~1"

if "%DESTINO%"=="" (
  echo.
  echo  Qrys.Mail — aplicar actualizacion
  echo  =================================
  echo.
  set /p DESTINO="Ruta de la instalacion [C:\Qrys.Mail]: "
  if "!DESTINO!"=="" set "DESTINO=C:\Qrys.Mail"
)

if not exist "%DESTINO%\package.json" (
  echo ERROR: No parece una instalacion de Qrys.Mail: %DESTINO%
  exit /b 1
)

echo.
echo Origen : %ORIGEN%
echo Destino: %DESTINO%
echo.
echo Se copiaran src, scripts, SQL, templates, tools y .bat
echo NO se tocaran: data\, .env, logs\, tmp\, node_modules\
echo.
set /p CONFIRM="Continuar? [S/N]: "
if /I not "%CONFIRM%"=="S" exit /b 0

echo.
echo Deteniendo servicio %SERVICE_NAME%...
net session >nul 2>&1
if not errorlevel 1 (
  sc query "%SERVICE_NAME%" >nul 2>&1
  if not errorlevel 1 net stop "%SERVICE_NAME%" >nul 2>&1
) else (
  echo AVISO: Detenga el servicio manualmente si aplica.
)

echo Copiando...

robocopy "%ORIGEN%src" "%DESTINO%\src" /E /NFL /NDL /NJH /NJS /NC /NS /NP /XF .env *.log
if errorlevel 8 ( echo ERROR robocopy src & exit /b 1 )

robocopy "%ORIGEN%scripts" "%DESTINO%\scripts" /E /NFL /NDL /NJH /NJS /NC /NS /NP /XF .export-baseline.json
if errorlevel 8 ( echo ERROR robocopy scripts & exit /b 1 )

robocopy "%ORIGEN%SQL" "%DESTINO%\SQL" /E /NFL /NDL /NJH /NJS /NC /NS /NP
if errorlevel 8 ( echo ERROR robocopy SQL & exit /b 1 )

robocopy "%ORIGEN%templates" "%DESTINO%\templates" /E /NFL /NDL /NJH /NJS /NC /NS /NP
if errorlevel 8 ( echo ERROR robocopy templates & exit /b 1 )

if exist "%ORIGEN%tools" robocopy "%ORIGEN%tools" "%DESTINO%\tools" /E /NFL /NDL /NJH /NJS /NC /NS /NP

for %%F in (
  package.json package-lock.json .env.example README.md
  instalar.bat instalar-servicio.bat desinstalar-servicio.bat iniciar-servicio.bat detener-servicio.bat
  cliente-nuevo.bat actualizar-cambios.bat exportar-actualizacion.bat aplicar-actualizacion.bat
) do (
  if exist "%ORIGEN%%%F" copy /Y "%ORIGEN%%%F" "%DESTINO%\%%F" >nul
)

echo.
echo npm install...
pushd "%DESTINO%"
if exist "package-lock.json" ( call npm ci --omit=dev ) else ( call npm install --omit=dev )
set "NPM_RC=%ERRORLEVEL%"
popd
if %NPM_RC% NEQ 0 echo AVISO: npm install fallo — ejecute manualmente.

echo.
echo Reiniciando servicio...
net session >nul 2>&1
if not errorlevel 1 (
  sc query "%SERVICE_NAME%" >nul 2>&1
  if not errorlevel 1 (
    net start "%SERVICE_NAME%"
    if errorlevel 1 (
      echo AVISO: Use iniciar-servicio.bat o npm start
    ) else (
      echo Servicio iniciado. Panel: http://127.0.0.1:4601
    )
  ) else (
    echo Servicio no registrado. Use instalar-servicio.bat
  )
)

echo.
echo Actualizacion aplicada.
echo IMPORTANTE: ejecute SQL\SPQ_FTR_MAIL_COLA.sql en la base si hubo cambios SQL.
echo Verifique: node scripts\verificar-instalacion.js
echo.
pause
