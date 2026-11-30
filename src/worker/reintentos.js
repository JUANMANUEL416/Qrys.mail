const { aptitud, tomarLote, reencolarTercero } = require("../db/cola");
const { motivoCorreoTercero } = require("../lib/validarDestino");

function paramsReintento(tenant) {
  const p = tenant?.programacion || {};
  return {
    loteReintento: Math.max(1, Number(p.loteReintento) || 5),
    pausaReintentoSeg: Math.max(0, Number(p.pausaReintentoSeg) || 60),
    pausaEntreEnviosReintentoMs: Math.max(0, Number(p.pausaEntreEnviosReintentoMs) || 4000),
    cadaVerificarNuevos: Math.max(1, Number(p.cadaVerificarNuevos) || 10),
    reintentosActivos: p.reintentosActivos !== false,
    maxIntentos: Number(p.maxIntentos) || 5,
  };
}

function puedeReintentar(apt, cfg) {
  return (
    cfg.reintentosActivos &&
    (apt.PENDIENTES ?? 0) === 0 &&
    (apt.PENDIENTES_REENCOLAR ?? 0) > 0
  );
}

async function intentarReencolar(cnx, tenant, { idTercero = null } = {}) {
  const cfg = paramsReintento(tenant);
  return reencolarTercero(cnx, {
    lote: cfg.loteReintento,
    idTercero,
    maxIntentos: cfg.maxIntentos,
    tenant,
  });
}

async function tomarTrasReencolar(cnx, tenant, worker, cfg) {
  return tomarLote(cnx, {
    worker,
    lote: cfg.loteReintento,
    soloPrioritarias: false,
    watchdogMin: tenant.programacion?.watchdogMin,
    maxIntentos: cfg.maxIntentos,
    tenant,
  });
}

/**
 * Tras N reintentos, comprueba si llegaron documentos nuevos sin rechazo previo.
 */
async function verificarPendientesFrescos(cnx, tenant, worker) {
  const apt = await aptitud(cnx, true, tenant);
  if ((apt.PENDIENTES ?? 0) <= 0) return { apt, documentos: [] };

  const p = tenant.programacion || {};
  const documentos = await tomarLote(cnx, {
    worker,
    lote: p.lote,
    soloPrioritarias: false,
    watchdogMin: p.watchdogMin,
    maxIntentos: p.maxIntentos,
    tenant,
  });

  return { apt, documentos };
}

function combinarCorreosMalos(vaciosSql = [], otros = []) {
  const map = new Map();
  for (const t of [...vaciosSql, ...otros]) {
    const id = String(t.IDTERCERO || "").trim();
    if (!id) continue;
    const motivo = t.MOTIVO || motivoCorreoTercero(t) || "Correo no válido";
    const prev = map.get(id);
    const pendientes = Number(t.PENDIENTES || 0) + Number(prev?.PENDIENTES || 0);
    map.set(id, {
      IDTERCERO: id,
      RAZONSOCIAL: t.RAZONSOCIAL || prev?.RAZONSOCIAL || "",
      EMAILRECIBOFE: t.EMAILRECIBOFE ?? prev?.EMAILRECIBOFE ?? "",
      EMAIL: t.EMAIL ?? prev?.EMAIL ?? "",
      PENDIENTES: pendientes,
      MOTIVO: motivo,
    });
  }
  return [...map.values()].sort((a, b) => b.PENDIENTES - a.PENDIENTES);
}

function filtrarCorreoInvalido(terceros = []) {
  return terceros
    .map((t) => {
      const motivo = motivoCorreoTercero(t);
      if (!motivo) return null;
      return { ...t, MOTIVO: motivo };
    })
    .filter(Boolean);
}

module.exports = {
  paramsReintento,
  puedeReintentar,
  intentarReencolar,
  tomarTrasReencolar,
  verificarPendientesFrescos,
  combinarCorreosMalos,
  filtrarCorreoInvalido,
};
