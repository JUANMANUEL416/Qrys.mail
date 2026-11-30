const { ESTADO, setEstado, getDatos, marcarNotificado } = require("../db/cola");
const conexiones = require("../db/pool");
const store = require("../config/store");
const prepararCorreo = require("./prepararCorreo");
const mailClient = require("../mail/client");
const err = require("../mail/errores");
const actividad = require("../lib/actividad");
const { validarDestino, validarAdjuntosPrevio } = require("../lib/validarDestino");

/**
 * Procesa un documento: prepara correo, envía SMTP, marca FTRE.NOTIFICADO.
 * @returns {Promise<{resultado: string, mensaje: string}>}
 */
async function colaViva(pool, tenant) {
  if (pool?.connected) return pool;
  return conexiones.obtener(tenant);
}

async function aplicarEstado(pool, tenant, args, log) {
  try {
    return await setEstado(await colaViva(pool, tenant), args);
  } catch (e) {
    log.warn(`La cola no respondió (${e.message}). Se reabre la conexión para no dejar el documento tomado.`);
    return setEstado(await conexiones.obtener(tenant), args);
  }
}

async function procesarDocumento({ pool, tenant, doc, worker, log }) {
  const cnsdoc = String(doc.CNSDOC).trim();
  const tipodoc = doc.TIPODOC || "FV";
  const t0 = Date.now();
  let datos = null;
  let poolCola = pool;
  let cerrado = false;

  const cerrar = (resultado, extra = {}) => {
    if (cerrado) return;
    cerrado = true;
    actividad.finalizarDoc(cnsdoc, {
      tenantId: tenant.id,
      resultado,
      duracionMs: Date.now() - t0,
      razonTercero: datos?.RAZON_DESTINATARIO,
      ...extra,
    });
  };

  actividad.iniciarDoc({
    tenantId: tenant.id,
    servidorId: tenant.servidorId,
    tenant: [store.servidorDe(tenant)?.nombre, tenant.nombre || tenant.database].filter(Boolean).join(" / "),
    database: tenant.database,
    cnsdoc,
    tipodoc,
  });

  const liberar = async (estado, mensaje, extra = {}) => {
    try {
      poolCola = await colaViva(poolCola, tenant);
      await aplicarEstado(poolCola, tenant, { tipodoc, cnsdoc, estado, mensaje, worker, ...extra }, log);
    } catch (e) {
      log.error(`No se pudo liberar ${cnsdoc} en la cola: ${e.message}`);
    }
  };

  try {
    poolCola = await colaViva(poolCola, tenant);
    if (!(await aplicarEstado(poolCola, tenant, { tipodoc, cnsdoc, estado: ESTADO.PREPARANDO, worker }, log))) {
      log.warn("La cola ya no reconoce a este worker; se abandona.");
      cerrar("OMITIDO", { mensaje: "Perdió reserva en cola" });
      return { resultado: "OMITIDO", mensaje: "Perdió reserva en cola" };
    }

    actividad.fase(cnsdoc, "PREPARANDO", "Obteniendo datos y armando correo", tenant.id);
    datos = await getDatos(poolCola, cnsdoc, tipodoc);
    actividad.tercero(cnsdoc, datos.RAZON_DESTINATARIO, tenant.id);
    const cfgCorreo = store.correoEfectivo(tenant);
    const esProduccion = tenant.esProduccion !== false;

    const valDestino = validarDestino(datos, cfgCorreo, esProduccion);
    if (!valDestino.ok) {
      log.warn(`Validación previa: ${valDestino.mensaje}`);
      await liberar(ESTADO.ERROR_VALIDACION, valDestino.mensaje, { liberar: true });
      cerrar("RECHAZADO", { mensaje: valDestino.mensaje, categoria: "CORREO_DESTINATARIO" });
      return { resultado: "RECHAZADO", mensaje: valDestino.mensaje };
    }

    const valAdj = validarAdjuntosPrevio(datos, cfgCorreo);
    if (!valAdj.ok) {
      log.warn(`Validación previa: ${valAdj.mensaje}`);
      await liberar(ESTADO.ERROR_VALIDACION, valAdj.mensaje, { liberar: true });
      cerrar("RECHAZADO", { mensaje: valAdj.mensaje });
      return { resultado: "RECHAZADO", mensaje: valAdj.mensaje };
    }

    const correo = await prepararCorreo.preparar(datos, cfgCorreo, { esProduccion, pool: poolCola, tenant });

    log.info(`Asunto DIAN: ${correo.asunto}`);
    log.info(`Adjunto: ${correo.nombres?.zip || correo.adjuntos?.[0]?.filename || "—"}`);
    log.info(
      `Destino: ${correo.destino}${!esProduccion ? " (base de pruebas → correo de pruebas)" : ""}${datos.IDTERCERO ? ` · TER ${datos.IDTERCERO}` : ""}`
    );

    if (!(await aplicarEstado(poolCola, tenant, { tipodoc, cnsdoc, estado: ESTADO.ENVIANDO, worker }, log))) {
      cerrar("OMITIDO", { mensaje: "Perdió reserva antes de enviar" });
      return { resultado: "OMITIDO", mensaje: "Perdió reserva antes de enviar" };
    }

    actividad.fase(cnsdoc, "ENVIANDO", `Enviando a ${correo.destino}`, tenant.id);
    await mailClient.enviar({
      cfg: cfgCorreo,
      destino: correo.destino,
      asunto: correo.asunto,
      html: correo.html,
      text: correo.text,
      adjuntos: correo.adjuntos,
    });

    poolCola = await colaViva(poolCola, tenant);
    const marcado = await marcarNotificado(poolCola, cnsdoc, tipodoc);
    if (!marcado) {
      log.warn("Correo enviado pero no se pudo marcar FTRE.NOTIFICADO.");
    }

    await liberar(ESTADO.PENDIENTE, `Enviado a ${correo.destino}`, { liberar: true });

    log.info(`Correo enviado y ${tipodoc === "FV" ? "factura" : "nota"} marcada como notificada.`);
    cerrar("ENVIADO", { mensaje: `Enviado a ${correo.destino}` });
    return { resultado: "ENVIADO", mensaje: `Enviado a ${correo.destino}` };
  } catch (e) {
    const clasificacion = e.clasificacion || err.clasificarExcepcion(e);

    if (clasificacion.tipo === err.VALIDACION) {
      log.warn(`Rechazado [${clasificacion.categoria || "VALIDACION"}]: ${clasificacion.mensaje}`);
      await liberar(ESTADO.ERROR_VALIDACION, clasificacion.mensaje, { liberar: true });
      cerrar("RECHAZADO", {
        mensaje: clasificacion.mensaje,
        codigoSmtp: clasificacion.codigoSmtp,
        categoria: clasificacion.categoria,
      });
      return { resultado: "RECHAZADO", mensaje: clasificacion.mensaje, clasificacion };
    }

    const espera = err.backoffSeg(doc.INTENTOS || 1);
    log.error(`Error técnico [${clasificacion.categoria || "TECNICO"}]: ${clasificacion.mensaje}. Reintento en ${espera}s.`);
    await liberar(ESTADO.ERROR_TECNICO, clasificacion.mensaje, { esperaSeg: espera, liberar: true });
    cerrar("REINTENTAR", {
      mensaje: `${clasificacion.mensaje} · reintento en ${espera}s`,
      codigoSmtp: clasificacion.codigoSmtp,
      categoria: clasificacion.categoria,
    });
    return { resultado: "REINTENTAR", mensaje: clasificacion.mensaje, clasificacion };
  }
}

module.exports = { procesarDocumento };
