const { sql } = require("./pool");
const store = require("../config/store");

const USUARIO = "MICROSERVICIO";

const ESTADO = {
  PENDIENTE: 0,
  ENCOLADO: 1,
  PREPARANDO: 2,
  ENVIANDO: 3,
  ERROR_TECNICO: 4,
  ERROR_VALIDACION: 5,
  MANUAL: 9,
};

async function spq(pool, procedimiento, { METODO, PARAMETROS = {}, USUARIO: usuario = USUARIO }) {
  const sobre = JSON.stringify({
    MODELO: procedimiento.replace(/^SPQ_/i, ""),
    METODO,
    USUARIO: usuario,
    PARAMETROS,
  });

  return pool.request().input("JSON", sql.NVarChar(sql.MAX), sobre).execute(procedimiento);
}

function cola(pool, metodo, parametros) {
  return spq(pool, "SPQ_FTR_MAIL_COLA", { METODO: metodo, PARAMETROS: parametros });
}

async function aptitud(pool, contarPendientes = false, tenant = null) {
  const r = await cola(pool, "APTITUD", {
    CONTAR_PENDIENTES: contarPendientes ? 1 : 0,
    ...(tenant ? store.parametrosAptitudSql(tenant) : {}),
  });
  const fila = r.recordset?.[0] || {};
  return {
    ...fila,
    apto: fila.OK === "OK",
    ES_PRODUCCION: !!fila.ES_PRODUCCION,
    PENDIENTES: fila.PENDIENTES ?? null,
    RECHAZADOS_TOTALES: fila.RECHAZADOS_TOTALES ?? null,
    PENDIENTES_REENCOLAR: fila.PENDIENTES_REENCOLAR ?? null,
    COLA_RECHAZADOS: fila.COLA_RECHAZADOS ?? null,
    COLA_REINTENTO: fila.COLA_REINTENTO ?? null,
    COLA_ACTIVOS: fila.COLA_ACTIVOS ?? null,
    COLA_PENDIENTE: fila.COLA_PENDIENTE ?? null,
    CORREO_MALO_FV: fila.CORREO_MALO_FV ?? null,
    CORREO_MALO_NC: fila.CORREO_MALO_NC ?? null,
    CORREO_MALO_ND: fila.CORREO_MALO_ND ?? null,
    CORREO_MALO_TOTAL: fila.CORREO_MALO_TOTAL ?? null,
  };
}

async function tomarLote(pool, { worker, lote, soloPrioritarias = false, watchdogMin, maxIntentos, tenant = null }) {
  const r = await cola(pool, "TOMAR_LOTE", {
    WORKER: worker,
    LOTE: lote,
    SOLO_PRIORITARIAS: soloPrioritarias ? 1 : 0,
    WATCHDOG_MIN: watchdogMin,
    MAX_INTENTOS: maxIntentos,
    ...(tenant ? store.parametrosDocumentosSql(tenant) : {}),
  });
  return r.recordset || [];
}

async function setEstado(pool, { tipodoc = "FV", cnsdoc, estado, mensaje, esperaSeg, worker, liberar = false }) {
  const r = await cola(pool, "SET_ESTADO", {
    TIPODOC: tipodoc,
    CNSDOC: cnsdoc,
    ESTADO: estado,
    MENSAJE: mensaje ? String(mensaje).slice(0, 500) : null,
    ESPERA_SEG: esperaSeg ?? null,
    WORKER: worker,
    LIBERAR: liberar ? 1 : 0,
  });
  return (r.recordset?.[0]?.TOMADA ?? 0) === 1;
}

async function getDatos(pool, cnsdoc, tipodoc = "FV") {
  const r = await cola(pool, "GET_DATOS", { CNSDOC: cnsdoc, TIPODOC: tipodoc });
  const fila = r.recordset?.[0];
  if (!fila || fila.OK !== "OK") {
    const tipo = tipodoc === "FV" ? "factura" : "nota";
    throw new Error(fila?.ERROR || `No se pudieron obtener los datos de la ${tipo}.`);
  }
  return fila;
}

async function marcarNotificado(pool, cnsdoc, tipodoc = "FV") {
  const r = await cola(pool, "MARCAR_NOTIFICADO", { CNSDOC: cnsdoc, TIPODOC: tipodoc });
  return r.recordset?.[0]?.OK === "OK";
}

async function reencolarTercero(pool, { lote, idTercero, maxIntentos, tenant = null } = {}) {
  const r = await cola(pool, "REENCOLAR_TERCERO", {
    LOTE: lote,
    IDTERCERO: idTercero || null,
    MAX_INTENTOS: maxIntentos,
    ...(tenant ? store.parametrosDocumentosSql(tenant) : {}),
  });
  const fila = r.recordset?.[0] || {};
  return {
    ok: fila.OK === "OK",
    reencolados: fila.REENCOLADOS ?? 0,
    idTercero: fila.IDTERCERO ?? null,
    error: fila.ERROR || null,
  };
}

async function tercerosReencolar(pool, tenant = null) {
  const r = await cola(pool, "TERCEROS_REENCOLAR", {
    ...(tenant
      ? {
          ...store.parametrosDocumentosSql(tenant),
          MAX_INTENTOS: Number(tenant.programacion?.maxIntentos) || 5,
        }
      : {}),
  });
  return r.recordset || [];
}

async function tercerosCorreoMalo(pool, tenant = null) {
  const r = await cola(pool, "TERCEROS_CORREO_MALO", {
    ...(tenant ? store.parametrosDocumentosSql(tenant) : {}),
  });
  return r.recordset || [];
}

const ETIQUETA_ESTADO = {
  0: "Pendiente",
  1: "En cola",
  2: "Preparando correo",
  3: "Enviando",
  4: "Error técnico",
  5: "Rechazado",
  9: "Proceso manual",
};

async function listarActividadCola(pool, { limite = 80 } = {}) {
  try {
    const r = await pool.request().query(`
      SELECT TOP (${Math.min(limite, 200)})
             C.TIPODOC, C.CNSDOC, C.ESTADO, C.INTENTOS, C.PRIORIDAD,
             C.F_ALTA, C.F_TOMADO, C.F_PROXINTENTO, C.F_ULT_CAMBIO, C.WORKER, C.MENSAJE,
             F.N_FACTURA,
             N_FACTURA_REF = COALESCE(F.N_FACTURA, N.N_FACTURA),
             RAZON_TERCERO = COALESCE(TF.RAZONSOCIAL, TN.RAZONSOCIAL),
             SEGUNDOS_EN_ESTADO = DATEDIFF(SECOND, COALESCE(C.F_TOMADO, C.F_ULT_CAMBIO, C.F_ALTA), SYSDATETIME()),
             SEGUNDOS_ESPERA = CASE
               WHEN C.F_PROXINTENTO IS NULL THEN NULL
               ELSE DATEDIFF(SECOND, SYSDATETIME(), C.F_PROXINTENTO)
             END
        FROM DBO.FTR_MAIL_COLA C WITH (NOLOCK)
        LEFT JOIN DBO.FTR F ON F.CNSFCT = C.CNSDOC AND C.TIPODOC = 'FV'
        LEFT JOIN DBO.FNOT N ON N.CNSFNOT = C.CNSDOC AND C.TIPODOC IN ('NC', 'ND')
        LEFT JOIN DBO.TER TF ON TF.IDTERCERO = F.IDTERCERO
        LEFT JOIN DBO.TER TN ON TN.IDTERCERO = N.IDTERCERO
       WHERE C.ESTADO IN (1, 2, 3, 9)
          OR (C.F_ULT_CAMBIO >= DATEADD(HOUR, -12, SYSDATETIME()) AND C.ESTADO IN (0, 4, 5))
       ORDER BY CASE WHEN C.ESTADO IN (1, 2, 3, 9) THEN 0 ELSE 1 END,
                COALESCE(C.F_TOMADO, C.F_ULT_CAMBIO, C.F_ALTA) DESC
    `);

    const filas = (r.recordset || []).map((f) => ({
      ...f,
      ESTADO_TEXTO: ETIQUETA_ESTADO[f.ESTADO] || `Estado ${f.ESTADO}`,
    }));

    return {
      activos: filas.filter((f) => [1, 2, 3, 9].includes(Number(f.ESTADO))),
      recientes: filas.filter((f) => ![1, 2, 3, 9].includes(Number(f.ESTADO))),
    };
  } catch (e) {
    if (/Invalid object name/i.test(e.message)) {
      return { activos: [], recientes: [], sinCola: true };
    }
    throw e;
  }
}

async function entorno(pool) {
  const r = await cola(pool, "ENTORNO", {});
  const fila = r.recordset?.[0] || {};
  if (fila.OK !== "OK") throw new Error("No se pudo consultar el entorno de la base.");
  return {
    ...fila,
    ES_PRODUCCION: !!fila.ES_PRODUCCION,
  };
}

module.exports = {
  ESTADO,
  USUARIO,
  spq,
  cola,
  aptitud,
  entorno,
  tomarLote,
  setEstado,
  getDatos,
  marcarNotificado,
  reencolarTercero,
  tercerosReencolar,
  tercerosCorreoMalo,
  listarActividadCola,
};
