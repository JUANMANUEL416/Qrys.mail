const { sql } = require("../db/pool");
const { spq } = require("../db/cola");
const { FormatoFnot01 } = require("./fmtFnot01");
const logoLib = require("../lib/logo");
const { obtenerDpr } = require("./obtenerDpr");

function recordset(result, idx) {
  return (result?.recordsets && result.recordsets[idx]) || [];
}

/** Llama SPQ_Json (router de modelos Qrystalos: FNOT_IMPRESION, DPRCOL, etc.). */
async function spqJson(pool, modelo, metodo, parametros) {
  const sobre = JSON.stringify({
    MODELO: modelo,
    METODO: metodo,
    USUARIO: "MICROSERVICIO",
    PARAMETROS: parametros,
  });
  return pool.request().input("JSON", sql.NVarChar(sql.MAX), sobre).execute("SPQ_Json");
}

/**
 * Genera el PDF de una nota crédito/débito en memoria (sin persistir en BD).
 * Usa FNOT_IMPRESION/DATOSFNOT + DPRCOL/LOGO, mismo flujo que ImprimeFormatoFnot.
 *
 * @param {import('mssql').ConnectionPool} pool
 * @param {string} cnsfnot
 * @param {object} [tenant] - Tenant con logo configurado en panel
 * @returns {Promise<string>} PDF en base64 puro
 */
async function generarPdfNota(pool, cnsfnot, tenant = null) {
  const cns = String(cnsfnot || "").trim();
  if (!cns) throw new Error("CNSFNOT requerido para generar el PDF de la nota.");

  const res = await spqJson(pool, "FNOT_IMPRESION", "DATOSFNOT", { CNSFNOT: cns });

  const cabecera = recordset(res, 0)[0];
  const detalle = recordset(res, 1);
  const dprSede = recordset(res, 2)[0];

  if (!cabecera) {
    throw new Error(`FNOT_IMPRESION/DATOSFNOT no devolvió datos para ${cns}.`);
  }

  let logo = tenant?.logo ? logoLib.leerComoBase64(tenant.logo, tenant) : null;
  if (!logo) {
    try {
      const resLogo = await spqJson(pool, "DPRCOL", "LOGO", { N_FACTURA: cabecera.N_FACTURA });
      const rsLogo = recordset(resLogo, 1).length ? recordset(resLogo, 1) : recordset(resLogo, 0);
      if (rsLogo[0]?.LOGO) logo = rsLogo[0].LOGO;
    } catch {
      // continúa sin logo
    }
  }

  const dpr = await obtenerDpr(pool, dprSede);
  const doc = await FormatoFnot01(cabecera, detalle, logo, dpr);
  const dataUri = doc.output("datauristring");
  return dataUri.includes(",") ? dataUri.split(",")[1] : dataUri;
}

module.exports = { generarPdfNota };
