@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

REM Instalacion completa: copiar carpeta al servidor y ejecutar este .bat
REM Uso: instalar.bat
REM      instalar.bat /sin-servicio   (solo dependencias y .env, sin servicio Windows)

set "SIN_SERVICIO=0"
if /I "%~1"=="/sin-servicio" set "SIN_SERVICIO=1"

echo.
echo  Qrys.Mail — Instalacion
echo  =======================
echo  Carpeta: %~dp0
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo ERROR: Node.js no esta instalado o no esta en el PATH.
  echo.
  echo Descargue e instale Node.js 20 LTS:
  echo   https://nodejs.org
  echo.
  pause
  exit /b 1
)

for /f "delims=" %%I in ('node -p "process.versions.node.split('.')[0]"') do set "NODE_MAJOR=%%I"
echo Node.js detectado: 
node -v
if %NODE_MAJOR% LSS 20 (
  echo ERROR: Se requiere Node.js 20 o superior.
  pause
  exit /b 1
)

echo.
echo [1/5] Creando carpetas...
if not exist "data" mkdir "data"
if not exist "data\logos" mkdir "data\logos"
if not exist "logs" mkdir "logs"
if not exist "tmp" mkdir "tmp"
if not exist "tools\nssm" mkdir "tools\nssm"

if not exist "data\config.json" (
  if exist "data\config.json.example" (
    copy /Y "data\config.json.example" "data\config.json" >nul
    echo       Creado data\config.json ^(configure SQL y tenants en el panel^)
  ) else (
    echo       AVISO: Falta data\config.json — configure despues en el panel
  )
) else (
  echo       data\config.json ya existe ^(conservado^)
)

echo.
echo [2/5] Preparando .env...
if not exist ".env" (
  if exist ".env.example" (
    copy /Y ".env.example" ".env" >nul
    echo       Creado .env desde .env.example
  ) else (
    echo ERROR: Falta .env.example
    pause
    exit /b 1
  )
)
node scripts\preparar-env.js
if errorlevel 1 (
  echo ERROR al preparar .env
  pause
  exit /b 1
)

echo.
echo [3/5] Instalando dependencias npm...
if exist "package-lock.json" (
  call npm ci --omit=dev
) else (
  call npm install --omit=dev
)
if errorlevel 1 (
  echo ERROR en npm install. Verifique conexion a internet o incluya node_modules en la copia.
  pause
  exit /b 1
)

echo.
echo [4/5] Verificando instalacion...
node scripts\verificar-instalacion.js
set "VERIFY_CODE=%ERRORLEVEL%"
if %VERIFY_CODE%==1 (
  echo.
  echo ERROR: La verificacion fallo. Corrija los puntos anteriores antes de continuar.
  pause
  exit /b 1
)

echo.
if "%SIN_SERVICIO%"=="1" (
  echo [5/5] Modo /sin-servicio — omitiendo registro de servicio Windows.
  echo.
  echo Para iniciar manualmente:
  echo   npm start
  echo   Panel: http://127.0.0.1:4601
  echo.
  pause
  exit /b 0
)

echo [5/5] Registrando servicio de Windows ^(requiere Administrador^)...
echo.
net session >nul 2>&1
if errorlevel 1 (
  echo Solicitando permisos de administrador para crear el servicio...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~dp0instalar-servicio.bat' -Verb RunAs -Wait"
  exit /b !ERRORLEVEL!
)

call "%~dp0instalar-servicio.bat"
exit /b %ERRORLEVEL%
