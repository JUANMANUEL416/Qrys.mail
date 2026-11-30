#!/usr/bin/env node
/**
 * Consulta pendientes en PCEM y ejecuta un ciclo forzado (one-shot).
 * Uso: node scripts/ciclo-forzado.js
 */
require("dotenv").config();

const os = require("os");
const store = require("../src/config/store");
const pool = require("../src/db/pool");
const { aptitud, tomarLote } = require("../src/db/cola");
const { procesarDocumento } = require("../src/worker/procesar");
const logger = require("../src/lib/logger");

async function consultarPendientes(cnx) {
  const q = await cnx.request().query(`
    SELECT 'FV' AS TIPODOC, F.CNSFCT AS CNSDOC, F.N_FACTURA, F.PREFIJODIANFE + F.CNSDIANFE AS NUMERO_DIAN,
           E.NOTIFICADO, F.F_FACTURA AS FECHA
    FROM DBO.FTR F
    INNER JOIN DBO.FTRE E ON F.N_FACTURA = E.FTRN_FACTURA AND F.PREFIJODIANFE = E.PREFIJO AND F.CNSDIANFE = E.N_FACTURA
    INNER JOIN DBO.FTRJSON J ON J.CNSFCT = F.CNSFCT
    WHERE COALESCE(F.FACTE, 0) = 2 AND COALESCE(E.NOTIFICADO, 0) = 0 AND COALESCE(F.ESTADO, '') = 'P'
      AND EXISTS (SELECT 1 FROM DBO.FTR_DOCS D WHERE D.N_FACTURA = F.N_FACTURA AND LEN(COALESCE(D.DOCBASE64, '')) > 100)
    UNION ALL
    SELECT CASE N.CLASE WHEN 'C' THEN 'NC' ELSE 'ND' END, N.CNSFNOT, N.N_FACTURA,
           COALESCE(N.PREFIJODIANFE, '') + COALESCE(N.CNSDIANFE, ''), E.NOTIFICADO, N.F_NOTA
    FROM DBO.FNOT N
    INNER JOIN DBO.FTRE E ON E.FTRN_FACTURA = N.N_FACTURA AND E.N_FACTURA = N.CNSFNOT
    INNER JOIN DBO.FNOTJSON J ON J.CNSFNOT = N.CNSFNOT AND J.CLASE = N.CLASE
    WHERE COALESCE(N.FACTE, 0) = 2 AND COALESCE(E.NOTIFICADO, 0) = 0 AND COALESCE(N.ESTADO, '') <> 'A'
      AND N.CLASE IN ('C', 'D')
    ORDER BY TIPODOC, FECHA
  `);
  return q.recordset || [];
}

async function main() {
  const tenants = store.tenantsActivos();
  if (!tenants.length) {
    console.log("No hay tenants activos.");
    process.exit(1);
  }

  const tenant = tenants.find((t) => t.database === "PCEM") || tenants[0];
  const srv = store.servidorDe(tenant);
  console.log(`\n=== Tenant: ${tenant.nombre} (${srv?.nombre || "SQL"} / ${tenant.database}) ===\n`);

  const cnx = await pool.obtener(tenant);
  const apt = await aptitud(cnx, true, tenant);

  console.log("Aptitud:", apt.apto ? "OK" : "KO", apt.MOTIVO || "");
  console.log("Pendientes (SPQ):", apt.PENDIENTES ?? "—");
  console.log("Producción:", apt.ES_PRODUCCION ? "Sí" : "No (→ correo pruebas)");

  let pendientes = [];
  try {
    pendientes = await consultarPendientes(cnx);
  } catch (e) {
    console.log("\nConsulta directa:", e.message);
  }

  const fv = pendientes.filter((p) => p.TIPODOC === "FV");
  const nc = pendientes.filter((p) => p.TIPODOC === "NC");
  const nd = pendientes.filter((p) => p.TIPODOC === "ND");

  console.log(`\nPendientes en BD: ${pendientes.length} total`);
  console.log(`  Facturas (FV): ${fv.length}`);
  console.log(`  Notas crédito (NC): ${nc.length}`);
  console.log(`  Notas débito (ND): ${nd.length}`);

  if (pendientes.length) {
    console.log("\nDetalle:");
    for (const p of pendientes.slice(0, 15)) {
      console.log(`  ${p.TIPODOC} · ${p.CNSDOC} · ref ${p.N_FACTURA} · DIAN ${p.NUMERO_DIAN || "—"}`);
    }
    if (pendientes.length > 15) console.log(`  … y ${pendientes.length - 15} más`);
  }

  if (!apt.apto) {
    console.log("\nNo se ejecuta ciclo: tenant no apto.");
    await pool.cerrarTodo();
    return;
  }

  const p = tenant.programacion;
  const worker = `manual:${os.pid}:${String(tenant.servidorId || "").slice(0, 8)}:${tenant.database}`.slice(0, 50);

  console.log(`\n--- Ciclo forzado (worker ${worker}, lote ${p.lote || 20}) ---\n`);

  const docs = await tomarLote(cnx, {
    worker,
    lote: p.lote || 20,
    soloPrioritarias: false,
    watchdogMin: p.watchdogMin || 90,
    maxIntentos: p.maxIntentos || 5,
    tenant,
  });

  if (!docs.length) {
    console.log("Nada tomado de la cola (ya en proceso o sin candidatas según SPQ).");
    await pool.cerrarTodo();
    return;
  }

  console.log(`Tomados: ${docs.length}`);
  const resultados = { ENVIADO: 0, RECHAZADO: 0, REINTENTAR: 0, OMITIDO: 0 };

  const enEjecucion = { ...tenant, esProduccion: apt.ES_PRODUCCION !== false };

  for (const doc of docs) {
    const log = logger.para(tenant.nombre, doc.CNSDOC);
    console.log(`Procesando ${doc.TIPODOC} ${doc.CNSDOC}…`);
    const r = await procesarDocumento({ pool: cnx, tenant: enEjecucion, doc, worker, log });
    resultados[r] = (resultados[r] || 0) + 1;
    console.log(`  → ${r}`);
  }

  console.log("\nResumen:", resultados);
  await pool.cerrarTodo();
}

main().catch((e) => {
  console.error("Error:", e.message);
  process.exit(1);
});
