# Qrys.Mail

Microservicio Node.js para **enviar por correo documentos electrónicos** (facturas, notas crédito y débito) a los clientes, con asunto en formato **DIAN Colombia**.

Basado en la misma arquitectura que [Qrys.Sisrpo](../Qrys.Sisrpo): panel de administración, cola SQL, worker por tenant y credenciales cifradas.

## Requisitos

- Node.js >= 20
- SQL Server con Qrystalos
- Servidor SMTP (Office 365, Gmail relay, etc.)

## Instalación en servidor Windows (cliente)

Despliegue típico: copiar la carpeta completa al servidor (por ejemplo `C:\Servicios\Qrys.Mail`) y ejecutar **una sola vez**:

```text
instalar.bat
```

Ese script:

1. Verifica Node.js >= 20
2. Crea carpetas `data`, `logs`, `tmp`, `data/logos`
3. Genera `.env` y claves (`QRYS_MAIL_KEY`, `SESSION_SECRET`)
4. Ejecuta `npm ci --omit=dev` (o `npm install` si no hay lock)
5. Verifica la instalación
6. Registra e inicia el **servicio de Windows** `QrysMail` (NSSM)

### Requisitos en el servidor

- Windows Server o Windows 10/11
- [Node.js 20 LTS](https://nodejs.org) en el PATH
- Acceso a SQL Server y SMTP
- Permisos de **Administrador** (solo al registrar el servicio)

### Paquete para el cliente

Incluya en la copia:

| Incluir | Excluir |
|---------|---------|
| `src`, `SQL`, `templates`, `scripts` | `.env` del entorno de desarrollo |
| `package.json`, `package-lock.json` | `logs/`, `tmp/` |
| `.env.example`, `data/config.json.example` | `data/config.json` con credenciales reales |
| `instalar.bat` y demás `.bat` | `node_modules` *(opcional: incluir si el servidor no tiene internet)* |

Si el servidor **no tiene internet**, ejecute `npm ci --omit=dev` en su máquina de desarrollo y copie también la carpeta `node_modules`.

### Scripts de operación

| Archivo | Uso |
|---------|-----|
| `instalar.bat` | Instalación completa (primera vez) |
| `instalar.bat /sin-servicio` | Solo dependencias y `.env`, sin servicio Windows |
| `instalar-servicio.bat` | Registrar/actualizar servicio (Administrador) |
| `desinstalar-servicio.bat` | Quitar servicio Windows |
| `iniciar-servicio.bat` | `net start QrysMail` |
| `detener-servicio.bat` | `net stop QrysMail` |
| `cliente-nuevo.bat` | Exportar paquete limpio para un cliente nuevo |
| `node scripts/verificar-instalacion.js` | Diagnóstico |

Panel tras instalar: http://127.0.0.1:4601

El servicio arranca automáticamente con Windows (`SERVICE_AUTO_START`).

### Exportar paquete para cliente nuevo

En su máquina de desarrollo, ejecute:

```text
cliente-nuevo.bat
```

Genera una carpeta en `dist\Qrys.Mail-{cliente}-{fecha}\` **sin** `.env`, `config.json`, `master.key`, logos ni logs de otros proyectos. Entregue esa carpeta al cliente y allí ejecute `instalar.bat`.

Opciones al exportar:
- **Nombre del cliente** — identifica la carpeta en `dist\`
- **Incluir node_modules** — para servidores sin internet
- **Crear ZIP** — para envío por correo o USB

## Instalación (desarrollo)

```powershell
cd c:\DevQuasar\qrystalos\Qrys.Mail
copy .env.example .env
npm install
npm run clave   # opcional: generar QRYS_MAIL_KEY
npm start
```

## SQL en la base del cliente

Ejecutar en cada base atendida:

1. `SQL/FTR_MAIL_COLA.sql`
2. `SQL/SPQ_FTR_MAIL_COLA.sql`

Activar el worker:

```sql
-- USVGS o variable equivalente en su instalación
EXEC SPK_USVGS @IDVARIABLE = 'FTR_MAIL_MODO', @VALOR = 'MICROSERVICIO'
```

Opcional — nombre comercial del emisor (campo 5 del asunto):

```sql
EXEC SPK_USVGS @IDVARIABLE = 'NOMBRECOMERCIAL', @VALOR = 'Mi Clínica S.A.S.'
```

## Criterio de documentos a enviar

### Facturas (FV)

| Condición | Tabla / campo |
|-----------|----------------|
| Notificada a DIAN | `FTR.FACTE = 2` |
| Sin correo al cliente | `FTRE.NOTIFICADO = 0` |
| JSON generado | existe fila en `FTRJSON` |
| PDF disponible | `FTR_DOCS.DOCBASE64` o columna `PDF` / `PDF_BASE64` en `FTRJSON` |

### Notas crédito / débito (NC / ND)

| Condición | Tabla / campo |
|-----------|----------------|
| Notificada a DIAN | `FNOT.FACTE = 2` |
| Registro electrónico | existe fila en `FTRE` (`FTRN_FACTURA` + `CNSFNOT`) |
| Sin correo al cliente | `FTRE.NOTIFICADO = 0` y `FTRE.FECHA_NOTIFICADO IS NULL` |
| Nota activa | `FNOT.ESTADO <> 'A'` |
| PDF | **Se genera en el microservicio** (`FormatoFnot01` + `FNOT_IMPRESION/DATOSFNOT`) |

No se exige `FNOTJSON`: la candidata se valida con `FTRE.NOTIFICADO` y `FECHA_NOTIFICADO`.

Tras envío exitoso: `FTRE.NOTIFICADO = 1`, `FECHA_NOTIFICADO = GETDATE()`.

## Asunto DIAN (Anexo Técnico)

Formato estricto, separado por `;` **sin espacios extra**:

```
NIT;RazónSocial;NúmeroFactura;01;NombreComercial
```

| Campo | Origen |
|-------|--------|
| NIT | `TER` emisor (`IDTERCEROINSTALADO`), sin puntos/guiones + DV |
| RazónSocial | `TER.RAZONSOCIAL` emisor |
| NúmeroFactura | `PREFIJODIANFE` + `CNSDIANFE` |
| CódigoDocumento | `01` factura, `91` nota crédito, `92` nota débito |
| NombreComercial | `USVGS NOMBRECOMERCIAL`, o `SED.DESCRIPCION`, o razón social |

Implementación: `src/mail/asuntoDian.js`

## Adjunto DIAN (ZIP)

El correo lleva **un solo archivo `.zip`** con nomenclatura DIAN (según `FTRE.ATTACHED_DOCNAME`):

| Archivo | Ejemplo |
|---------|---------|
| ZIP | `z090020043501026900897391.zip` |
| PDF dentro | `ad090020043501026900897391.pdf` |
| XML dentro | `ad090020043501026900897391.xml` |

El prefijo `ad…` se toma de `FTRE.ATTACHED_DOCNAME`; el ZIP usa `z` + el mismo sufijo numérico.

## Configuración

| Archivo | Contenido |
|---------|-----------|
| `.env` | Puerto, `QRYS_MAIL_KEY`, `SESSION_SECRET` |
| `data/config.json` | **Servidores SQL** (cada uno con su host y credenciales) y **tenants** (base + SMTP + plantilla, ligados a un servidor) |
| `templates/correo.html` | Plantilla por defecto del cuerpo |

Una instalación atiende varios servidores. En cada servidor puede haber varias bases. La conexión, la cola y el logo quedan aislados por `servidor + base`: el mismo nombre de base en otro servidor no comparte pool ni archivo de logo.

El logo de cada base se guarda en `data/logos/{servidor-id}/{tenant-id}.png`.

**Cada base (tenant)** pertenece a un servidor SQL e incluye: nombre, NIT emisor, **logo institucional**, SMTP, plantilla HTML, **tipos de documento a enviar (FV/NC/ND)** y programación del worker.

Por tenant puede configurarse:
- Qué enviar: facturas (FV), notas crédito (NC), notas débito (ND)
- **Orden por tipo:** prioridad numérica (menor = primero). Por defecto FV 1, NC 2, ND 3
- **NC desde factura:** fecha mínima de la factura referenciada (`FTR.F_FACTURA`); las NC de facturas más antiguas no entran en la cola

El logo se guarda en `data/logos/{servidor-id}/{tenant-id}.png` (o jpg/gif/webp) y se usa en:
- Plantilla del correo (`{{LOGO_HTML}}` vía adjunto embebido)
- PDF de notas crédito/débito (prioridad sobre el logo de la sede en SQL)

## Destinatario

Por cada factura, el correo va al tercero en `FTR.IDTERCERO`:

1. `TER.EMAILRECIBOFE` (prioritario)
2. `TER.EMAIL` si el anterior está vacío

Para pruebas sin tocar TER: **Destino pruebas** en la configuración de esa base.

## Estructura

```
Qrys.Mail/
├── SQL/                    # Cola y SPQ
├── src/
│   ├── config/             # store + crypto
│   ├── db/                 # pool + cola
│   ├── mail/               # asunto DIAN + SMTP
│   ├── pdf/                # generador PDF notas (FormatoFnot01)
│   ├── worker/             # scheduler + procesar
│   └── admin/              # panel web
├── templates/correo.html
└── data/config.json
```

## Licencia

Uso interno IX Colombia, SAS.
