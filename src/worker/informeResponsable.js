const store = require("../config/store");
const pool = require("../db/pool");
const { aptitud, tercerosCorreoMalo, tercerosReencolar } = require("../db/cola");
const mailClient = require("../mail/client");
const actividad = require("../lib/actividad");
const logger = require("../lib/logger");
const { combinarCorreosMalos, filtrarCorreoInvalido } = require("./reintentos");

function escHtml(texto) {
  return String(texto ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function fmtHora(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("es-CO", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return iso;
  }
}

function filaEvento(e) {
  const doc = e.cnsdoc ? `${escHtml(e.tipodoc || "FV")} ${escHtml(e.cnsdoc)}` : "—";
  return `<tr>
    <td>${escHtml(fmtHora(e.ts))}</td>
    <td>${doc}</td>
    <td>${escHtml(e.razonTercero || "—")}</td>
    <td>${escHtml(e.tipo || "—")}</td>
    <td>${escHtml(e.detalle || "")}</td>
  </tr>`;
}

function filaCorreoMalo(t) {
  const email = [t.EMAILRECIBOFE, t.EMAIL].filter(Boolean).join(" / ") || "—";
  return `<tr>
    <td>${escHtml(t.IDTERCERO || "—")}</td>
    <td>${escHtml(t.RAZONSOCIAL || "—")}</td>
    <td>${escHtml(email)}</td>
    <td>${escHtml(t.MOTIVO || "Correo no válido")}</td>
    <td style="text-align:right">${escHtml(t.PENDIENTES ?? 0)}</td>
  </tr>`;
}

function construirInforme({
  tenant,
  resumen,
  pendientes,
  rechazadosTotales,
  pendientesReencolar,
  colaRechazados,
  colaReintento,
  colaActivos,
  esProduccion,
  envioPausado,
  motivoPausa,
  tercerosCorreoMalos = [],
  correoMalo = {},
  rechazadosCorreoHora = {},
}) {
  const nombre = tenant.nombre || tenant.database;
  const { conteos, eventos, desde, hasta, total, rechazadosCorreo = {} } = resumen;

  const filas =
    eventos.length > 0
      ? eventos.map(filaEvento).join("")
      : `<tr><td colspan="5" style="padding:12px;color:#666">Sin movimientos de documentos en esta hora.</td></tr>`;

  const filasCorreosMalos =
    tercerosCorreoMalos.length > 0
      ? tercerosCorreoMalos.map(filaCorreoMalo).join("")
      : `<tr><td colspan="5" style="padding:12px;color:#666">Sin terceros con correo faltante o inválido.</td></tr>`;

  const html = `
    <div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#1a1a1a;max-width:720px">
      <h2 style="margin:0 0 8px;font-size:18px">Qrys.Mail — Informe horario</h2>
      <p style="margin:0 0 16px;color:#555">
        <strong>${escHtml(nombre)}</strong> (${escHtml(tenant.database)})<br/>
        Período: ${escHtml(fmtHora(desde))} – ${escHtml(fmtHora(hasta))}
      </p>

      <table style="border-collapse:collapse;margin-bottom:16px;width:100%">
        <tr>
          <td style="padding:8px 12px;background:#e8f5e9;border:1px solid #c8e6c9"><strong>Enviados</strong><br/>${conteos.enviados}</td>
          <td style="padding:8px 12px;background:#ffebee;border:1px solid #ffcdd2"><strong>Rechazados</strong><br/>${conteos.rechazados}</td>
          <td style="padding:8px 12px;background:#fff8e1;border:1px solid #ffecb3"><strong>Reintentos</strong><br/>${conteos.reintentos}</td>
          <td style="padding:8px 12px;background:#eceff1;border:1px solid #cfd8dc"><strong>Omitidos</strong><br/>${conteos.omitidos}</td>
        </tr>
      </table>

      <p style="margin:0 0 16px">
        <strong>Total procesados:</strong> ${total} ·
        <strong>Listos para enviar:</strong> ${pendientes ?? "—"} ·
        <strong>Rechazados totales:</strong> ${rechazadosTotales ?? "—"} ·
        <strong>Por reencolar:</strong> ${pendientesReencolar ?? "—"} ·
        <strong>Entorno:</strong> ${esProduccion ? "Producción" : "Pruebas"} ·
        <strong>Estado envío:</strong> ${envioPausado ? `Detenido (${escHtml(motivoPausa || "pausa activa")})` : "Activo"}
      </p>

      <p style="margin:0 0 16px;color:#555;font-size:13px">
        Cola SQL — activos: ${colaActivos ?? "—"} · rechazados: ${colaRechazados ?? "—"} · reintento: ${colaReintento ?? "—"}
      </p>

      <table style="border-collapse:collapse;margin-bottom:16px;width:100%;font-size:13px">
        <tr style="background:#fff3e0">
          <td style="padding:8px 12px;border:1px solid #ffe0b2"><strong>Bloqueados por correo (total)</strong><br/>${correoMalo.total ?? 0}</td>
          <td style="padding:8px 12px;border:1px solid #ffe0b2"><strong>Facturas (FV)</strong><br/>${correoMalo.fv ?? 0}</td>
          <td style="padding:8px 12px;border:1px solid #ffe0b2"><strong>Notas crédito (NC)</strong><br/>${correoMalo.nc ?? 0}</td>
          <td style="padding:8px 12px;border:1px solid #ffe0b2"><strong>Notas débito (ND)</strong><br/>${correoMalo.nd ?? 0}</td>
        </tr>
        <tr style="background:#fff8e1">
          <td colspan="4" style="padding:8px 12px;border:1px solid #ffe0b2">
            <strong>Rechazados por correo en la última hora:</strong>
            ${rechazadosCorreoHora.total ?? 0}
            (FV: ${rechazadosCorreoHora.fv ?? 0} · NC: ${rechazadosCorreoHora.nc ?? 0} · ND: ${rechazadosCorreoHora.nd ?? 0})
          </td>
        </tr>
      </table>

      <h3 style="margin:24px 0 8px;font-size:15px">Terceros con correo faltante o inválido</h3>
      <table style="border-collapse:collapse;width:100%;font-size:13px;margin-bottom:16px">
        <thead>
          <tr style="background:#fff3e0">
            <th style="padding:8px;border:1px solid #ddd;text-align:left">Tercero</th>
            <th style="padding:8px;border:1px solid #ddd;text-align:left">Razón social</th>
            <th style="padding:8px;border:1px solid #ddd;text-align:left">Correo en TER</th>
            <th style="padding:8px;border:1px solid #ddd;text-align:left">Motivo</th>
            <th style="padding:8px;border:1px solid #ddd;text-align:right">Pendientes</th>
          </tr>
        </thead>
        <tbody>${filasCorreosMalos}</tbody>
      </table>

      <h3 style="margin:0 0 8px;font-size:15px">Detalle (última hora)</h3>
      <table style="border-collapse:collapse;width:100%;font-size:13px">
        <thead>
          <tr style="background:#f5f5f5">
            <th style="padding:8px;border:1px solid #ddd;text-align:left">Hora</th>
            <th style="padding:8px;border:1px solid #ddd;text-align:left">Documento</th>
            <th style="padding:8px;border:1px solid #ddd;text-align:left">Tercero</th>
            <th style="padding:8px;border:1px solid #ddd;text-align:left">Resultado</th>
            <th style="padding:8px;border:1px solid #ddd;text-align:left">Detalle</th>
          </tr>
        </thead>
        <tbody>${filas}</tbody>
      </table>
    </div>
  `;

  const textoCorreos = tercerosCorreoMalos.length
    ? [
        "",
        `Documentos bloqueados por correo inválido — total: ${correoMalo.total ?? 0} (FV: ${correoMalo.fv ?? 0}, NC: ${correoMalo.nc ?? 0}, ND: ${correoMalo.nd ?? 0})`,
        `Rechazados por correo en la última hora: ${rechazadosCorreoHora.total ?? 0} (FV: ${rechazadosCorreoHora.fv ?? 0}, NC: ${rechazadosCorreoHora.nc ?? 0}, ND: ${rechazadosCorreoHora.nd ?? 0})`,
        "",
        "Terceros con correo faltante o inválido:",
        ...tercerosCorreoMalos.map(
          (t) =>
            `${t.IDTERCERO || "—"} | ${t.RAZONSOCIAL || "—"} | ${t.MOTIVO || "—"} | pendientes: ${t.PENDIENTES ?? 0}`
        ),
      ]
    : [
        "",
        `Documentos bloqueados por correo inválido — total: ${correoMalo.total ?? 0} (FV: ${correoMalo.fv ?? 0}, NC: ${correoMalo.nc ?? 0}, ND: ${correoMalo.nd ?? 0})`,
        `Rechazados por correo en la última hora: ${rechazadosCorreoHora.total ?? 0} (FV: ${rechazadosCorreoHora.fv ?? 0}, NC: ${rechazadosCorreoHora.nc ?? 0}, ND: ${rechazadosCorreoHora.nd ?? 0})`,
        "",
        "Terceros con correo faltante o inválido: ninguno.",
      ];

  const texto = [
    `Informe horario Qrys.Mail — ${nombre} (${tenant.database})`,
    `Período: ${fmtHora(desde)} – ${fmtHora(hasta)}`,
    `Enviados: ${conteos.enviados} | Rechazados: ${conteos.rechazados} | Reintentos: ${conteos.reintentos} | Omitidos: ${conteos.omitidos}`,
    `Listos: ${pendientes ?? "—"} | Rechazados totales: ${rechazadosTotales ?? "—"} | Por reencolar: ${pendientesReencolar ?? "—"} | Entorno: ${esProduccion ? "Producción" : "Pruebas"} | Envío: ${envioPausado ? "Detenido" : "Activo"}`,
    ...textoCorreos,
    "",
    "Detalle:",
    ...eventos.map(
      (e) =>
        `${fmtHora(e.ts)} | ${e.tipodoc || "FV"} ${e.cnsdoc || "—"} | ${e.razonTercero || "—"} | ${e.tipo} | ${e.detalle || ""}`
    ),
  ].join("\n");

  return { html, text: texto };
}

async function enviarInformeHorario(tenant, { horas = 1 } = {}) {
  const cfg = store.correoEfectivo(tenant);
  const destino = cfg.correoResponsable;
  if (!destino) return false;

  if (!store.correoConfigurado(tenant.correo)) {
    logger.warn(`Informe horario omitido en ${tenant.database}: correo no configurado.`);
    return false;
  }

  const resumen = actividad.resumenPeriodo(tenant, horas);

  let pendientes = null;
  let rechazadosTotales = null;
  let pendientesReencolar = null;
  let colaRechazados = null;
  let colaReintento = null;
  let colaActivos = null;
  let esProduccion = null;
  let tercerosCorreoMalos = [];
  let correoMalo = { total: 0, fv: 0, nc: 0, nd: 0 };
  try {
    const cnx = await pool.obtener(tenant);
    const apt = await aptitud(cnx, true, tenant);
    pendientes = apt.PENDIENTES;
    rechazadosTotales = apt.RECHAZADOS_TOTALES;
    pendientesReencolar = apt.PENDIENTES_REENCOLAR;
    colaRechazados = apt.COLA_RECHAZADOS;
    colaReintento = apt.COLA_REINTENTO;
    colaActivos = apt.COLA_ACTIVOS;
    esProduccion = apt.ES_PRODUCCION;
    correoMalo = {
      total: apt.CORREO_MALO_TOTAL ?? 0,
      fv: apt.CORREO_MALO_FV ?? 0,
      nc: apt.CORREO_MALO_NC ?? 0,
      nd: apt.CORREO_MALO_ND ?? 0,
    };

    const vacios = await tercerosCorreoMalo(cnx, tenant);
    const reencolar = await tercerosReencolar(cnx, tenant);
    tercerosCorreoMalos = combinarCorreosMalos(vacios, filtrarCorreoInvalido(reencolar));
  } catch (e) {
    logger.warn(`Informe horario: no se pudo consultar cola de ${tenant.database}: ${e.message}`);
  }

  const rechazadosCorreoHora = resumen.rechazadosCorreo || { total: 0, fv: 0, nc: 0, nd: 0 };
  const tenantCfg = store.tenant(tenant.id) || tenant;
  const { html, text } = construirInforme({
    tenant,
    resumen,
    pendientes,
    rechazadosTotales,
    pendientesReencolar,
    colaRechazados,
    colaReintento,
    colaActivos,
    esProduccion,
    envioPausado: !!tenantCfg.envioPausado,
    motivoPausa: tenantCfg.motivoPausa,
    tercerosCorreoMalos,
    correoMalo,
    rechazadosCorreoHora,
  });

  const nombre = tenant.nombre || tenant.database;
  await mailClient.enviar({
    cfg,
    destino,
    asunto: `[Qrys.Mail] Informe horario — ${nombre} (${resumen.conteos.enviados} env., ${resumen.conteos.rechazados} rech.)`,
    html,
    text,
  });

  logger.info(`Informe horario enviado a ${destino} (${tenant.database}).`);
  return true;
}

module.exports = { enviarInformeHorario, construirInforme };
