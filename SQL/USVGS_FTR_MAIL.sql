/*
	Variables USVGS para Qrys.Mail
	Ejecutar en cada base atendida por el microservicio (ej. PCEM).

	Orden sugerido:
	1. FTR_MAIL_COLA.sql
	2. SPQ_FTR_MAIL_COLA.sql
	3. Este script
*/

/* ── Crear variable (si no existe) ─────────────────────────────────────── */

INSERT INTO DBO.USVGS (IDVARIABLE, DESCRIPCION, TP_VARIABLE, DATO, INDVIGENCIA, OBSERVACION)
SELECT
    'FTR_MAIL_MODO',
    'Modo envío correo factura electrónica (Qrys.Mail)',
    'Alfanumerica',
    '',  /* Vacío = worker apagado. Use MICROSERVICIO para activar. */
    1,
    'Valores: vacío/FRONTEND = sin microservicio · MICROSERVICIO = Qrys.Mail procesa la cola.'
WHERE NOT EXISTS (SELECT 1 FROM DBO.USVGS WHERE IDVARIABLE = 'FTR_MAIL_MODO');

/* Opcional: nombre comercial en asunto DIAN (campo 5) */
INSERT INTO DBO.USVGS (IDVARIABLE, DESCRIPCION, TP_VARIABLE, DATO, INDVIGENCIA, OBSERVACION)
SELECT
    'NOMBRECOMERCIAL',
    'Nombre comercial del emisor (asunto DIAN correo FE)',
    'TEXTO',
    '',
    1,
    'Usado en asunto DIAN: NIT;RazónSocial;NúmeroFactura;01;NombreComercial'
WHERE NOT EXISTS (SELECT 1 FROM DBO.USVGS WHERE IDVARIABLE = 'NOMBRECOMERCIAL');

/* ── Activar microservicio (cuando termine las pruebas) ─────────────────── */

UPDATE DBO.USVGS
   SET DATO = 'MICROSERVICIO',
       INDVIGENCIA = 1
 WHERE IDVARIABLE = 'FTR_MAIL_MODO';

/* ── Desactivar (rollback) ──────────────────────────────────────────────── */
/*
UPDATE DBO.USVGS
   SET DATO = ''
 WHERE IDVARIABLE = 'FTR_MAIL_MODO';
*/

/* ── Verificar ──────────────────────────────────────────────────────────── */

SELECT IDVARIABLE, DATO, DESCRIPCION, INDVIGENCIA
  FROM DBO.USVGS
 WHERE IDVARIABLE IN ('FTR_MAIL_MODO', 'NOMBRECOMERCIAL', 'BDATA_PRODUCCION', 'IDTERCEROINSTALADO');
