const os = require("os");
const store = require("../config/store");
const pool = require("../db/pool");
const { aptitud, tomarLote } = require("../db/cola");
const { procesarDocumento } = require("./procesar");
const { enviarAlertaLoteRechazado } = require("./alertaResponsable");
const { enviarInformeHorario } = require("./informeResponsable");
const {
  paramsReintento,
  puedeReintentar,
  intentarReencolar,
  tomarTrasReencolar,
  verificarPendientesFrescos,
} = require("./reintentos");
const logger = require("../lib/logger");
const actividad = require("../lib/actividad");

const estado = {
  arrancado: null,
  enEspera: null,
  envioGlobalPausado: false,
  motivoGlobalPausa: null,
  tenants: new Map(),
};

const lazos = new Map();
let deteniendo = false;

function idWorker(tenant) {
  const srv = String(tenant.servidorId || "").slice(0, 8);
  return `${os.hostname()}:${process.pid}:${srv}:${tenant.database}`.slice(0, 50);
}

function eventoTenant(tenant, tipo, detalle) {
  actividad.evento({
    tenantId: tenant.id,
    servidorId: tenant.servidorId,
    tenant: tenant.nombre || tenant.database,
    database: tenant.database,
    tipo,
    detalle,
  });
}

function resumenTenant(tenant) {
  if (!estado.tenants.has(tenant.id)) {
    estado.tenants.set(tenant.id, {
      id: tenant.id,
      nombre: tenant.nombre,
      servidorId: tenant.servidorId || null,
      servidor: store.servidor(tenant.servidorId)?.nombre || null,
      database: tenant.database,
      enEjecucion: false,
      ultimoCiclo: null,
      proximoCiclo: null,
      apto: null,
      motivo: null,
      modo: null,
      nitBase: null,
      pendientes: null,
      rechazadosTotales: null,
      pendientesReencolar: null,
      colaRechazados: null,
      colaReintento: null,
      colaActivos: null,
      colaPendiente: null,
      totales: { enviados: 0, rechazados: 0, reintentos: 0, omitidos: 0 },
      ultimoError: null,
      envioPausado: !!tenant.envioPausado,
      motivoPausa: tenant.motivoPausa || null,
      reintentosAcumulados: 0,
      ultimoTerceroReintento: null,
      enModoReintento: false,
      cicloInicio: null,
      proximaEsperaMs: null,
    });
  }
  const resumen = estado.tenants.get(tenant.id);
  if (tenant.nombre) resumen.nombre = tenant.nombre;
  if (tenant.database) resumen.database = tenant.database;
  if (tenant.servidorId) {
    resumen.servidorId = tenant.servidorId;
    resumen.servidor = store.servidor(tenant.servidorId)?.nombre || resumen.servidor;
  }
  return resumen;
}

function enVentana(programacion, ahora = new Date()) {
  const dias = programacion.dias || [];
  if (dias.length && !dias.includes(ahora.getDay())) return false;

  const minutos = ahora.getHours() * 60 + ahora.getMinutes();
  const [hi, mi] = String(programacion.horaInicio || "00:00").split(":").map(Number);
  const [hf, mf] = String(programacion.horaFin || "23:59").split(":").map(Number);
  const inicio = hi * 60 + mi;
  const fin = hf * 60 + mf;

  if (fin < inicio) return minutos >= inicio || minutos <= fin;
  return minutos >= inicio && minutos <= fin;
}

function aplicarAptitud(resumen, apt, { actualizarContadores = true } = {}) {
  resumen.apto = apt.apto;
  resumen.motivo = apt.MOTIVO;
  resumen.modo = apt.MODO;
  resumen.nitBase = apt.NIT;
  resumen.esProduccion = apt.ES_PRODUCCION;

  if (actualizarContadores) {
    resumen.pendientes = apt.PENDIENTES;
    resumen.rechazadosTotales = apt.RECHAZADOS_TOTALES;
    resumen.pendientesReencolar = apt.PENDIENTES_REENCOLAR;
    resumen.colaRechazados = apt.COLA_RECHAZADOS;
    resumen.colaReintento = apt.COLA_REINTENTO;
    resumen.colaActivos = apt.COLA_ACTIVOS;
    resumen.colaPendiente = apt.COLA_PENDIENTE;
  }
}

function detalleColaVacia(apt) {
  return `0 tomados · listos ${apt.PENDIENTES ?? 0} · rechazados ${apt.RECHAZADOS_TOTALES ?? 0} · por reencolar ${apt.PENDIENTES_REENCOLAR ?? 0}`;
}

function esperar(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function procesarLote({
  tenant,
  enEjecucion,
  documentos,
  worker,
  log,
  resumen,
  modoReintento = false,
  pausaEntreMs = 0,
}) {
  const resultados = [];
  const detallesRechazo = [];

  for (let i = 0; i < documentos.length; i += 1) {
    const doc = documentos[i];
    if (deteniendo || estado.envioGlobalPausado) break;

    const tenantVivo = store.tenant(tenant.id);
    if (tenantVivo?.envioPausado) break;

    const logDoc = logger.para(tenant.nombre || tenant.database, doc.CNSDOC);
    try {
      const { resultado, mensaje } = await procesarDocumento({
        pool: enEjecucion.pool,
        tenant: enEjecucion.tenant,
        doc,
        worker,
        log: logDoc,
      });

      resultados.push(resultado);
      if (resultado === "ENVIADO") resumen.totales.enviados += 1;
      else if (resultado === "RECHAZADO") {
        resumen.totales.rechazados += 1;
        detallesRechazo.push(mensaje || "Rechazado");
      } else if (resultado === "REINTENTAR") resumen.totales.reintentos += 1;
      else resumen.totales.omitidos += 1;
    } catch (e) {
      resultados.push("ERROR");
      resumen.ultimoError = e.message;
      logDoc.error(`Fallo no controlado: ${e.message}`, { stack: e.stack });
      actividad.finalizarDoc(String(doc.CNSDOC).trim(), {
        tenantId: tenant.id,
        resultado: "REINTENTAR",
        mensaje: e.message,
      });
    }

    if (modoReintento && pausaEntreMs > 0 && i < documentos.length - 1) {
      await esperar(pausaEntreMs);
    }
  }

  return { resultados, detallesRechazo };
}

function calcularEsperaCiclo({ resultados, programacion, cfgReintento, modoReintento }) {
  const p = programacion || {};
  const intervaloMs = Math.max(60000, (Number(p.intervaloMin) || 5) * 60000);
  const exitoMs = Math.max(300, Number(p.pausaEntreLotesExitoMs) || 1000);

  if (!resultados.length) {
    return { continuarEnseguida: false, esperaMs: intervaloMs };
  }

  const continuarEnseguida = resultados.every((r) => r === "ENVIADO");
  if (continuarEnseguida) {
    return { continuarEnseguida: true, esperaMs: exitoMs };
  }

  const huboRechazo = resultados.some((r) => r === "RECHAZADO" || r === "REINTENTAR");
  if (huboRechazo && modoReintento && cfgReintento) {
    const pausaReintentoMs = Math.max(1000, (Number(cfgReintento.pausaReintentoSeg) || 60) * 1000);
    return { continuarEnseguida: false, esperaMs: pausaReintentoMs };
  }

  return { continuarEnseguida: false, esperaMs: intervaloMs };
}

async function ejecutarCiclo(tenant, { soloPrioritarias = false } = {}) {
  const resumen = resumenTenant(tenant);
  if (resumen.enEjecucion || deteniendo) return { continuarEnseguida: false };

  const tenantActual = store.tenant(tenant.id) || tenant;
  resumen.envioPausado = !!tenantActual.envioPausado;
  resumen.motivoPausa = tenantActual.motivoPausa || null;

  if (estado.envioGlobalPausado) {
    resumen.apto = false;
    resumen.motivo = "ENVIO_PAUSADO_GLOBAL";
    return { continuarEnseguida: false };
  }

  if (tenantActual.envioPausado) {
    resumen.apto = false;
    resumen.motivo = "ENVIO_PAUSADO";
    return { continuarEnseguida: false };
  }

  resumen.enEjecucion = true;
  resumen.cicloInicio = new Date().toISOString();
  resumen.proximoCiclo = null;
  const etiquetaLog = [store.servidorDe(tenantActual)?.nombre, tenantActual.nombre || tenantActual.database]
    .filter(Boolean)
    .join(" / ");
  const log = logger.para(etiquetaLog);
  let todosResultados = [];
  let modoReintento = false;
  let cfgReintento = null;

  try {
    const cnx = await pool.obtener(tenantActual);
    const apt = await aptitud(cnx, !soloPrioritarias, tenantActual);

    aplicarAptitud(resumen, apt, { actualizarContadores: !soloPrioritarias });

    if (!apt.apto) {
      log.debug(`Sin procesar: ${apt.MOTIVO}`);
      return { continuarEnseguida: false };
    }

    if (String(apt.NIT || "").trim() !== String(tenant.nit || "").trim()) {
      resumen.apto = false;
      resumen.motivo = "NIT_NO_COINCIDE";
      log.error(`NIT de ${tenant.database} (${apt.NIT}) no coincide con el configurado (${tenant.nit}).`);
      return { continuarEnseguida: false };
    }

    const cfgCorreo = store.correoEfectivo(tenantActual);
    if (!store.correoConfigurado(tenantActual.correo)) {
      resumen.apto = false;
      resumen.motivo = "SIN_SMTP";
      log.error("No hay correo configurado (SMTP o Mailtrap).");
      return { continuarEnseguida: false };
    }

    const tenantEnvio = { ...tenantActual, esProduccion: apt.ES_PRODUCCION !== false };
    const enEjecucionCtx = { pool: cnx, tenant: tenantEnvio };
    const worker = idWorker(tenant);
    const p = tenant.programacion;
    cfgReintento = paramsReintento(tenantActual);

    let documentos = await tomarLote(cnx, {
      worker,
      lote: soloPrioritarias ? Math.min(p.lote, 5) : p.lote,
      soloPrioritarias,
      watchdogMin: p.watchdogMin,
      maxIntentos: p.maxIntentos,
      tenant,
    });

    if (
      !documentos.length &&
      !soloPrioritarias &&
      puedeReintentar(apt, cfgReintento)
    ) {
      let reenc = await intentarReencolar(cnx, tenantActual, {
        idTercero: resumen.ultimoTerceroReintento,
      });

      if (reenc.reencolados === 0 && resumen.ultimoTerceroReintento) {
        resumen.ultimoTerceroReintento = null;
        reenc = await intentarReencolar(cnx, tenantActual, { idTercero: null });
      }

      if (reenc.reencolados > 0) {
        documentos = await tomarTrasReencolar(cnx, tenantActual, worker, cfgReintento);
        modoReintento = documentos.length > 0;
        resumen.ultimoTerceroReintento = reenc.idTercero;
        resumen.enModoReintento = modoReintento;
        log.info(
          `Reencolados ${reenc.reencolados} doc(s) del tercero ${reenc.idTercero || "—"} (reintento automático).`
        );
        eventoTenant(tenant, "REENCOLAR", `${reenc.reencolados} doc(s) · TER ${reenc.idTercero || "—"}`);
      } else {
        resumen.ultimoTerceroReintento = null;
        resumen.enModoReintento = false;
      }
    } else if (documentos.length) {
      resumen.enModoReintento = false;
    }

    if (!documentos.length) {
      const detalle = detalleColaVacia(apt);
      log.debug(detalle);
      if (!soloPrioritarias) eventoTenant(tenant, "CICLO", detalle);
      return { continuarEnseguida: false, esperaMs: Math.max(60000, (Number(tenant.programacion?.intervaloMin) || 5) * 60000) };
    }

    log.info(`${documentos.length} documento(s) tomado(s)${soloPrioritarias ? " (prioritarias)" : modoReintento ? " (reintento)" : ""}.`);
    eventoTenant(
      tenant,
      "CICLO",
      `${documentos.length} documento(s) en lote${modoReintento ? " · reintento" : ""}`
    );

    const { resultados, detallesRechazo } = await procesarLote({
      tenant,
      enEjecucion: enEjecucionCtx,
      documentos,
      worker,
      log,
      resumen,
      modoReintento,
      pausaEntreMs: modoReintento ? cfgReintento.pausaEntreEnviosReintentoMs : 0,
    });
    todosResultados = resultados;

    if (modoReintento) {
      resumen.reintentosAcumulados = (resumen.reintentosAcumulados || 0) + documentos.length;

      if (resumen.reintentosAcumulados >= cfgReintento.cadaVerificarNuevos) {
        resumen.reintentosAcumulados = 0;
        const { apt: aptFresco, documentos: frescos } = await verificarPendientesFrescos(cnx, tenantActual, worker);

        if (frescos.length) {
          log.info(`${frescos.length} documento(s) nuevo(s) detectado(s); se priorizan sobre reintentos.`);
          eventoTenant(tenant, "CICLO", `${frescos.length} pendiente(s) fresco(s) tras reintentos`);

          const frescosProc = await procesarLote({
            tenant,
            enEjecucion: enEjecucionCtx,
            documentos: frescos,
            worker,
            log,
            resumen,
            modoReintento: false,
            pausaEntreMs: 0,
          });
          todosResultados = [...todosResultados, ...frescosProc.resultados];
        }

        aplicarAptitud(resumen, aptFresco, { actualizarContadores: !soloPrioritarias });
      }
    }

    const plan = calcularEsperaCiclo({
      resultados: todosResultados,
      programacion: p,
      cfgReintento,
      modoReintento,
    });
    resumen.proximaEsperaMs = plan.esperaMs;

    if (plan.continuarEnseguida) {
      log.debug(`Ciclo exitoso; siguiente lote en ${plan.esperaMs} ms.`);
    } else if (todosResultados.some((r) => r === "RECHAZADO" || r === "REINTENTAR")) {
      log.info(`Ciclo con rechazos/reintentos; siguiente lote en ${Math.round(plan.esperaMs / 1000)} s.`);
    }

    if (
      resultados.length > 0 &&
      resultados.every((r) => r === "RECHAZADO") &&
      !modoReintento &&
      !estado.envioGlobalPausado
    ) {
      const motivo = `Lote completo rechazado (${resultados.length} documento(s)).`;
      store.pausarEnvioTenant(tenant.id, motivo);
      resumen.envioPausado = true;
      resumen.motivoPausa = motivo;
      resumen.apto = false;
      resumen.motivo = "ENVIO_PAUSADO";

      eventoTenant(tenant, "PAUSA", motivo);

      try {
        await enviarAlertaLoteRechazado(tenantActual, { documentos, detalles: detallesRechazo });
      } catch (e) {
        log.error(`No se pudo enviar alerta al responsable: ${e.message}`);
        resumen.ultimoError = `Alerta responsable: ${e.message}`;
      }

      log.warn(`${motivo} Envío detenido para ${tenant.database}.`);
    }

    return plan;
  } catch (e) {
    resumen.ultimoError = e.message;
    logger.error(`Ciclo fallido en ${tenant.database}: ${e.message}`, { stack: e.stack });
    return {
      continuarEnseguida: false,
      esperaMs: Math.max(60000, (Number(tenant.programacion?.intervaloMin) || 5) * 60000),
    };
  } finally {
    resumen.enEjecucion = false;
    resumen.cicloInicio = null;
    resumen.ultimoCiclo = new Date().toISOString();
  }
}

function programar(tenant) {
  const p = tenant.programacion;
  const resumen = resumenTenant(tenant);

  const normal = async () => {
    if (deteniendo) return;

    let esperaMs = Math.max(60000, (Number(p.intervaloMin) || 5) * 60000);
    if (enVentana(p)) {
      const plan = await ejecutarCiclo(tenant, { soloPrioritarias: false });
      if (plan?.esperaMs) esperaMs = plan.esperaMs;
    }

    resumen.proximoCiclo = new Date(Date.now() + esperaMs).toISOString();
    resumen.proximaEsperaMs = esperaMs;
    lazos.set(`${tenant.id}:normal`, setTimeout(normal, esperaMs));
  };

  const prioritario = async () => {
    if (deteniendo) return;
    await ejecutarCiclo(tenant, { soloPrioritarias: true });
    const ms = Math.max(15, Number(p.intervaloPrioridadSeg) || 60) * 1000;
    lazos.set(`${tenant.id}:prio`, setTimeout(prioritario, ms));
  };

  const desfase = Math.floor(Math.random() * 5000);
  resumen.proximoCiclo = new Date(Date.now() + desfase).toISOString();
  resumen.proximaEsperaMs = desfase;
  lazos.set(`${tenant.id}:normal`, setTimeout(normal, desfase));
  lazos.set(`${tenant.id}:prio`, setTimeout(prioritario, desfase + 2000));
}

const INTERVALO_INFORME_MS = 60 * 60 * 1000;

function programarInformeHorario() {
  const tick = async () => {
    if (deteniendo) return;

    for (const tenant of store.tenantsActivos()) {
      try {
        await enviarInformeHorario(tenant);
      } catch (e) {
        logger.error(`Informe horario fallido (${tenant.database}): ${e.message}`);
      }
    }

    lazos.set("informe:horario", setTimeout(tick, INTERVALO_INFORME_MS));
  };

  lazos.set("informe:horario", setTimeout(tick, INTERVALO_INFORME_MS));
}

function iniciar() {
  deteniendo = false;
  estado.arrancado = new Date().toISOString();
  estado.enEspera = null;

  const tenants = store.tenantsActivos();
  if (!tenants.length) {
    estado.enEspera = "No hay bases atendidas activas.";
    logger.warn("No hay tenants activos.");
    return;
  }

  if (!store.servidores().some((s) => s.server)) {
    estado.enEspera = "Falta configurar al menos un servidor SQL.";
    tenants.forEach(resumenTenant);
    logger.warn("Falta SQL. Worker en espera.");
    return;
  }

  for (const tenant of tenants) {
    resumenTenant(tenant);
    programar(tenant);
    logger.info(`Tenant activo: ${tenant.nombre || tenant.database}`);
  }

  programarInformeHorario();
}

async function recargar() {
  detenerTimers();
  estado.tenants.clear();
  await pool.cerrarTodo();
  iniciar();
}

function detenerTimers() {
  for (const [clave, timer] of lazos) {
    clearTimeout(timer);
    lazos.delete(clave);
  }
}

async function pausar(esperaMaxMs = 120000, motivo = null) {
  deteniendo = true;
  detenerTimers();
  if (motivo) estado.enEspera = motivo;

  const limite = Date.now() + esperaMaxMs;
  while ([...estado.tenants.values()].some((t) => t.enEjecucion) && Date.now() < limite) {
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function detener(esperaMaxMs = 120000) {
  await pausar(esperaMaxMs);
  await pool.cerrarTodo();
}

function instantanea() {
  return {
    arrancado: estado.arrancado,
    deteniendo,
    enEspera: estado.enEspera,
    envioGlobalPausado: estado.envioGlobalPausado,
    motivoGlobalPausa: estado.motivoGlobalPausa,
    tenants: [...estado.tenants.values()],
  };
}

async function refrescarEstadoTenants() {
  for (const tenant of store.tenantsActivos()) {
    const resumen = resumenTenant(tenant);
    try {
      const cnx = await pool.obtener(tenant);
      const apt = await aptitud(cnx, true, tenant);

      aplicarAptitud(resumen, apt);

      const cfgTenant = store.tenant(tenant.id);
      resumen.envioPausado = !!cfgTenant?.envioPausado;
      resumen.motivoPausa = cfgTenant?.motivoPausa || null;

      if (apt.apto) {
        if (String(apt.NIT || "").trim() !== String(tenant.nit || "").trim()) {
          resumen.apto = false;
          resumen.motivo = "NIT_NO_COINCIDE";
        } else if (!store.correoConfigurado(tenant.correo)) {
          resumen.apto = false;
          resumen.motivo = "SIN_SMTP";
        }
      }
    } catch (e) {
      resumen.apto = false;
      resumen.motivo = e.message;
      resumen.ultimoError = e.message;
    }
  }
}

async function forzarCiclo(tenantId) {
  const tenant = store.tenant(tenantId);
  if (!tenant) throw new Error("Tenant no encontrado.");
  await ejecutarCiclo(tenant, { soloPrioritarias: false });
  return resumenTenant(tenant);
}

function pausarEnvioGlobal(motivo = "Envío detenido manualmente.") {
  estado.envioGlobalPausado = true;
  estado.motivoGlobalPausa = String(motivo).slice(0, 500);
  actividad.evento({ tipo: "PAUSA_GLOBAL", detalle: estado.motivoGlobalPausa });
  logger.warn(`Envío global pausado: ${estado.motivoGlobalPausa}`);
}

function reanudarEnvioGlobal() {
  estado.envioGlobalPausado = false;
  estado.motivoGlobalPausa = null;
  actividad.evento({ tipo: "REANUDAR_GLOBAL", detalle: "Envío reanudado manualmente." });
  logger.info("Envío global reanudado.");
}

function reanudarEnvioTenant(tenantId) {
  store.reanudarEnvioTenant(tenantId);
  const resumen = resumenTenant({ id: tenantId });
  if (resumen) {
    resumen.envioPausado = false;
    resumen.motivoPausa = null;
  }
  actividad.evento({
    tenantId,
    servidorId: resumen?.servidorId,
    tenant: resumen?.nombre,
    database: resumen?.database,
    tipo: "REANUDAR",
    detalle: "Envío reanudado para esta base.",
  });
}

module.exports = {
  iniciar,
  pausar,
  detener,
  recargar,
  instantanea,
  refrescarEstadoTenants,
  forzarCiclo,
  ejecutarCiclo,
  enVentana,
  pausarEnvioGlobal,
  reanudarEnvioGlobal,
  reanudarEnvioTenant,
};
