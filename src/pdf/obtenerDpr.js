/**
 * Datos del propietario/emisor para el encabezado del PDF (DPR).
 * Replica la lógica del front (Fnot.js): con FACTSEDE=NO usa TER instalado, no rs2.
 */

function dprTieneDatos(dpr) {
  if (!dpr || typeof dpr !== "object") return false;
  const razon = String(dpr.RAZONSOCIAL || "").trim();
  const nit = String(dpr.NIT || "").trim();
  return !!(razon || nit);
}

async function leerFactSede(pool) {
  try {
    const r = await pool.request().query(`
      SELECT LTRIM(RTRIM(COALESCE(DBO.FNK_VALORVARIABLE('FACTSEDE'), ''))) AS V
    `);
    return r.recordset?.[0]?.V || "";
  } catch {
    return "";
  }
}

async function leerTerInstalado(pool) {
  const r = await pool.request().query(`
    SELECT TER.RAZONSOCIAL, TER.NIT, TER.DV, TER.DIRECCION,
           CIU.NOMBRE AS CIUDAD, TER.TELEFONOS, TER.EMAIL
      FROM DBO.TER
      LEFT JOIN DBO.CIU ON CIU.CIUDAD = TER.CIUDAD
     WHERE TER.IDTERCERO = LTRIM(RTRIM(COALESCE(DBO.FNK_VALORVARIABLE('IDTERCEROINSTALADO'), '')))
  `);
  return r.recordset?.[0] || null;
}

/**
 * @param {import('mssql').ConnectionPool} pool
 * @param {object|null} dprSede - recordset 2 de FNOT_IMPRESION/DATOSFNOT
 */
async function obtenerDpr(pool, dprSede) {
  const factSede = await leerFactSede(pool);

  if (factSede === "SI" && dprTieneDatos(dprSede)) {
    return dprSede;
  }

  const instalado = await leerTerInstalado(pool);
  if (instalado) return instalado;

  return dprTieneDatos(dprSede) ? dprSede : {};
}

module.exports = { obtenerDpr, dprTieneDatos, leerTerInstalado };
