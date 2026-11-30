const MAX_EVENTOS = 150;
const MAX_EN_CURSO = 40;

const enCurso = new Map();
const eventos = [];

function ahora() {
  return new Date().toISOString();
}

function segundosDesde(iso) {
  if (!iso) return null;
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
}

function empujarEvento(evt) {
  eventos.unshift({ ...evt, ts: evt.ts || ahora() });
  if (eventos.length > MAX_EVENTOS) eventos.length = MAX_EVENTOS;
}

function claveDoc(tenantId, cnsdoc) {
  return `${tenantId || "_"}|${String(cnsdoc).trim()}`;
}

function ubicar(cnsdoc, tenantId) {
  const id = String(cnsdoc).trim();
  if (tenantId) {
    const clave = claveDoc(tenantId, id);
    const actual = enCurso.get(clave);
    if (actual) return { clave, actual };
  }
  const hits = [...enCurso.entries()].filter(([, d]) => d.cnsdoc === id && (!tenantId || d.tenantId === tenantId));
  if (hits.length === 1) return { clave: hits[0][0], actual: hits[0][1] };
  return null;
}

function iniciarDoc({ tenantId, tenant, database, servidorId, cnsdoc, tipodoc = "FV", razonTercero = null }) {
  const doc = String(cnsdoc).trim();
  const clave = claveDoc(tenantId, doc);
  enCurso.set(clave, {
    cnsdoc: doc,
    tipodoc,
    tenantId,
    servidorId: servidorId || null,
    tenant: tenant || database,
    database,
    razonTercero: razonTercero ? String(razonTercero).trim() : null,
    fase: "INICIO",
    detalle: "Documento tomado del lote",
    inicio: ahora(),
    faseDesde: ahora(),
  });
  empujarEvento({
    tipo: "INICIO",
    tenantId,
    servidorId,
    tenant,
    database,
    cnsdoc: doc,
    razonTercero,
    detalle: "Tomada del lote",
  });
}

function tercero(cnsdoc, razonTercero, tenantId = null) {
  const hallado = ubicar(cnsdoc, tenantId);
  if (!hallado) return;
  hallado.actual.razonTercero = razonTercero ? String(razonTercero).trim() : null;
  enCurso.set(hallado.clave, hallado.actual);
}

function fase(cnsdoc, faseNombre, detalle = "", tenantId = null) {
  const hallado = ubicar(cnsdoc, tenantId);
  if (!hallado) return;
  hallado.actual.fase = faseNombre;
  hallado.actual.detalle = detalle;
  hallado.actual.faseDesde = ahora();
  enCurso.set(hallado.clave, hallado.actual);
}

function finalizarDoc(cnsdoc, { tenantId = null, resultado, mensaje = "", duracionMs = null, razonTercero = null, codigoSmtp = null, categoria = null } = {}) {
  const hallado = ubicar(cnsdoc, tenantId);
  const actual = hallado?.actual;
  const doc = String(cnsdoc).trim();
  if (hallado) enCurso.delete(hallado.clave);
  empujarEvento({
    tipo: resultado || "FIN",
    tenantId: actual?.tenantId || tenantId,
    servidorId: actual?.servidorId || null,
    tenant: actual?.tenant,
    database: actual?.database,
    cnsdoc: doc,
    tipodoc: actual?.tipodoc || "FV",
    razonTercero: razonTercero || actual?.razonTercero || null,
    detalle: mensaje,
    codigoSmtp,
    categoria,
    duracionSeg: duracionMs != null ? Math.round(duracionMs / 1000) : null,
  });
}

function evento({ tenantId, servidorId, tenant, database, tipo, detalle }) {
  empujarEvento({ tipo, tenantId, servidorId, tenant, database, cnsdoc: null, detalle });
}

function esRechazoCorreo(e) {
  if (String(e.tipo || "").toUpperCase() !== "RECHAZADO") return false;
  if (e.categoria === "CORREO_DESTINATARIO" || e.categoria === "DESTINATARIO_LOCAL") return true;
  const d = String(e.detalle || "").toLowerCase();
  return (
    (/correo|email|ter\.email|destinatario/.test(d) || /no tiene correo|correo inválido|formato inválido/.test(d)) &&
    !/\[smtp\s/i.test(d)
  );
}

function resumenPeriodo(filtro, horas = 1) {
  const desdeMs = Date.now() - horas * 3600000;
  const tiposDoc = new Set(["ENVIADO", "RECHAZADO", "REINTENTAR", "OMITIDO"]);
  const tenantId = filtro && typeof filtro === "object" ? filtro.id : null;
  const database = filtro && typeof filtro === "object" ? filtro.database : filtro;

  const filtrados = eventos.filter((e) => {
    if (!e.ts || new Date(e.ts).getTime() < desdeMs) return false;
    if (!tiposDoc.has(String(e.tipo || "").toUpperCase())) return false;
    if (tenantId) return e.tenantId === tenantId;
    return e.database === database && !e.tenantId;
  });

  const conteos = { enviados: 0, rechazados: 0, reintentos: 0, omitidos: 0 };
  const rechazadosCorreo = { total: 0, fv: 0, nc: 0, nd: 0 };

  for (const e of filtrados) {
    const t = String(e.tipo || "").toUpperCase();
    if (t === "ENVIADO") conteos.enviados += 1;
    else if (t === "RECHAZADO") {
      conteos.rechazados += 1;
      if (esRechazoCorreo(e)) {
        rechazadosCorreo.total += 1;
        const td = String(e.tipodoc || "FV").toUpperCase();
        if (td === "NC") rechazadosCorreo.nc += 1;
        else if (td === "ND") rechazadosCorreo.nd += 1;
        else rechazadosCorreo.fv += 1;
      }
    } else if (t === "REINTENTAR") conteos.reintentos += 1;
    else if (t === "OMITIDO") conteos.omitidos += 1;
  }

  return {
    desde: new Date(desdeMs).toISOString(),
    hasta: ahora(),
    conteos,
    rechazadosCorreo,
    total: filtrados.length,
    eventos: filtrados.slice(0, 40),
  };
}

function instantanea() {
  const docs = [...enCurso.values()].map((d) => ({
    ...d,
    segundosTotal: segundosDesde(d.inicio),
    segundosEnFase: segundosDesde(d.faseDesde),
  }));

  return {
    enCurso: docs,
    eventos: eventos.slice(0, 80),
  };
}

module.exports = { iniciarDoc, fase, finalizarDoc, evento, tercero, resumenPeriodo, instantanea };
