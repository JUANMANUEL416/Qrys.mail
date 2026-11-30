const $ = (sel, raiz = document) => raiz.querySelector(sel);
const $$ = (sel, raiz = document) => [...raiz.querySelectorAll(sel)];

let config = null;
let temporizadorEstado = null;
let temporizadorActividad = null;
let temporizadorCiclos = null;
let ciclosWorker = null;
let logoPendiente = null;

function nombreServidor(id) {
  return (config?.servidores || []).find((s) => s.id === id)?.nombre || "";
}

function etiquetaBase(t) {
  if (!t) return "—";
  const nombre = t.nombre || t.database || "—";
  const srv = t.servidor || nombreServidor(t.servidorId);
  const db = t.database && t.nombre ? t.database : "";
  const contexto = [srv, db].filter(Boolean).join(" / ");
  return contexto ? `${nombre} · ${contexto}` : nombre;
}

function leerArchivoComoDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("No se pudo leer el archivo."));
    reader.readAsDataURL(file);
  });
}

function mostrarLogoPreview(tenantId, tieneLogo, vistaPrevia = null) {
  const cont = $("#tenant-logo-preview");
  if (vistaPrevia) {
    cont.innerHTML = `<img src="${vistaPrevia}" alt="Vista previa del logo" />`;
    return;
  }
  if (tenantId && tieneLogo) {
    cont.innerHTML = `<img src="/api/tenants/${tenantId}/logo?t=${Date.now()}" alt="Logo configurado" />`;
    return;
  }
  cont.innerHTML = '<span class="logo-tenant__vacio">Sin logo</span>';
}

const MOTIVOS = {
  MODO_INACTIVO: "FTR_MAIL_MODO no está en 'MICROSERVICIO'.",
  SIN_COLA: "Falta la tabla/cola FTR_MAIL_COLA en la base.",
  SIN_NIT: "Falta IDTERCEROINSTALADO / NIT del emisor en la base.",
  NIT_NO_COINCIDE: "El NIT de la base no coincide con el configurado en el tenant.",
  SIN_SMTP: "No hay servidor SMTP configurado para esta base.",
  ENVIO_PAUSADO: "El envío está detenido para esta base.",
  ENVIO_PAUSADO_GLOBAL: "El envío está detenido manualmente (todas las bases).",
};

const CORRECCIONES = {
  MODO_INACTIVO:
    "En SQL Server, en esta base: EXEC SPK_USVGS @IDVARIABLE = 'FTR_MAIL_MODO', @VALOR = 'MICROSERVICIO'",
  SIN_COLA: "Ejecute en esta base: SQL/FTR_MAIL_COLA.sql y SQL/SPQ_FTR_MAIL_COLA.sql",
  SIN_NIT: "Configure en USVGS la variable IDTERCEROINSTALADO con el tercero emisor de la instalación.",
  NIT_NO_COINCIDE: "Panel → Bases y correo → Editar → ajuste «NIT emisor» al NIT real de la base.",
  SIN_SMTP: "Panel → Bases y correo → Editar → complete host, usuario, clave y correo de pruebas.",
  ENVIO_PAUSADO: "Pulse «Reanudar envíos» en la ficha de esta base cuando haya corregido el problema.",
  ENVIO_PAUSADO_GLOBAL: "Pulse «Reanudar envíos» en la cabecera de Estado o Actividad.",
};

function avisosEstadoTenant(t) {
  const bloques = [];

  if (t.esProduccion === false) {
    bloques.push({
      tipo: "aviso",
      titulo: "Base de pruebas",
      texto: "Los correos de facturas se redirigen al correo de pruebas configurado, no al tercero real.",
    });
  } else if (t.esProduccion === true) {
    bloques.push({
      tipo: "ok",
      titulo: "Base de producción",
      texto: "Los correos se envían al tercero real (TER.EMAILRECIBOFE / TER.EMAIL).",
    });
  }

  if (t.apto === false && t.motivo) {
    let texto = CORRECCIONES[t.motivo] || "Revise la configuración de la base y del tenant en el panel.";
    if (t.motivo === "ENVIO_PAUSADO" && t.motivoPausa) {
      texto = `${t.motivoPausa} ${texto}`;
    }
    if (t.motivo === "MODO_INACTIVO" && t.modo) {
      texto = `Valor leído en la base: «${t.modo}». Debe ser MICROSERVICIO. ${texto}`;
    }
    if (t.motivo === "NIT_NO_COINCIDE" && t.nitBase) {
      texto = `NIT en la base: ${t.nitBase}. ${texto}`;
    }
    bloques.push({
      tipo: "error",
      titulo: MOTIVOS[t.motivo] || t.motivo,
      texto,
    });
  } else if (t.enEjecucion) {
    bloques.push({ tipo: "aviso", titulo: "Procesando", texto: "Hay un ciclo en ejecución en este momento." });
  } else if (t.apto !== false) {
    bloques.push({ tipo: "ok", titulo: "Operativo", texto: "La base está lista para procesar la cola de correos." });
  }

  if ((t.rechazadosTotales ?? 0) > 0) {
    bloques.push({
      tipo: "aviso",
      titulo: `${t.rechazadosTotales} rechazados totales`,
      texto:
        "Documentos sin notificar en estado Rechazado (validación: correo, PDF, SMTP, etc.). El worker no los reintenta solo; corrija la causa y reencole desde Qrystalos.",
    });
  }

  if ((t.pendientesReencolar ?? 0) > 0) {
    bloques.push({
      tipo: "aviso",
      titulo: `${t.pendientesReencolar} pendientes por reencolar`,
      texto:
        "Incluye rechazados y errores técnicos con intentos agotados. No salen en «Cola activa»; requieren ENCOLAR manual tras corregir el problema.",
    });
  }

  if ((t.pendientes ?? 0) === 0 && (t.rechazadosTotales ?? 0) > 0 && t.apto !== false && !t.enEjecucion) {
    bloques.push({
      tipo: "aviso",
      titulo: "Sin trabajo tomable",
      texto: `Listos para enviar: 0. Los ${t.rechazadosTotales} restantes están rechazados y explican por qué el ciclo no toma documentos.`,
    });
  }

  if (t.ultimoError) {
    bloques.push({ tipo: "error", titulo: "Último error", texto: t.ultimoError });
  }

  return bloques;
}

function pildoraEstado(t) {
  if (t.envioPausado || t.motivo === "ENVIO_PAUSADO" || t.motivo === "ENVIO_PAUSADO_GLOBAL") {
    return { clase: "pildora--error", texto: "Envío detenido" };
  }
  if (t.enEjecucion) return { clase: "pildora--alerta", texto: "Procesando" };
  if (t.apto === false) return { clase: "pildora--error", texto: "Detenido" };
  if (t.apto === true) return { clase: "pildora--ok", texto: "Operativo" };
  return { clase: "pildora--neutra", texto: "En espera" };
}

function renderAvisosEstado(bloques) {
  if (!bloques.length) return "";
  return `<div class="estado-tenant__avisos">${bloques
    .map(
      (b) => `
    <div class="alerta alerta--${b.tipo === "error" ? "error" : b.tipo === "aviso" ? "aviso" : "ok"}">
      <strong>${escapar(b.titulo)}</strong>
      <p>${escapar(b.texto)}</p>
    </div>`
    )
    .join("")}</div>`;
}

async function api(metodo, ruta, cuerpo, signal) {
  const res = await fetch(ruta, {
    method: metodo,
    headers: cuerpo ? { "Content-Type": "application/json" } : undefined,
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    signal,
  });
  const data = await res.json().catch(() => ({ ok: false, error: "Respuesta inválida del servicio." }));
  if (!data.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

function actualizarControlesEnvio(estado) {
  const pausado = !!estado?.envioGlobalPausado;
  for (const id of ["btn-pausar-envio", "btn-pausar-envio-act"]) {
    const el = $(`#${id}`);
    if (el) el.classList.toggle("oculto", pausado);
  }
  for (const id of ["btn-reanudar-envio", "btn-reanudar-envio-act"]) {
    const el = $(`#${id}`);
    if (el) el.classList.toggle("oculto", !pausado);
  }

  const aviso = $("#estado-pausa-global");
  if (aviso) {
    if (pausado) {
      aviso.textContent = estado.motivoGlobalPausa || "Envío detenido manualmente para todas las bases.";
      aviso.classList.remove("oculto");
    } else {
      aviso.classList.add("oculto");
    }
  }
}

async function pausarEnvios() {
  const motivo = prompt("Motivo de la detención (opcional):", "Detenido manualmente desde el panel.");
  if (motivo === null) return;
  await api("POST", "/api/envio/pausar", { motivo: motivo || "Detenido manualmente." });
  mostrarAviso("Envíos detenidos.", "aviso");
  await cargarEstado();
  await refrescarActividad();
}

async function reanudarEnvios() {
  await api("POST", "/api/envio/reanudar");
  mostrarAviso("Envíos reanudados.", "ok");
  await cargarEstado();
  await refrescarActividad();
}

async function reanudarEnvioTenant(tenantId) {
  await api("POST", `/api/tenants/${tenantId}/envio/reanudar`);
  mostrarAviso("Envío reanudado para esta base.", "ok");
  await cargarEstado();
}

function escapar(texto) {
  return String(texto ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}

function mostrarAviso(texto, tipo = "ok") {
  const el = $("#aviso");
  el.className = `alerta alerta--${tipo === "error" ? "error" : tipo === "aviso" ? "aviso" : "ok"}`;
  el.textContent = texto;
  el.classList.remove("oculto");
  setTimeout(() => el.classList.add("oculto"), 6000);
}

function mostrarEn(selector, texto, tipo) {
  const el = $(selector);
  if (!texto) {
    el.classList.add("oculto");
    el.textContent = "";
    return;
  }
  el.className = `alerta alerta--${tipo === "error" ? "error" : tipo === "aviso" ? "aviso" : "ok"}`;
  el.textContent = texto;
  el.classList.remove("oculto");
}

function cambiarVista(nombre) {
  $$(".nav__item").forEach((b) => b.classList.toggle("activo", b.dataset.vista === nombre));
  $$(".vista").forEach((s) => s.classList.toggle("oculto", s.dataset.vista !== nombre));
}

function arrancarSondeo() {
  clearInterval(temporizadorEstado);
  temporizadorEstado = setInterval(cargarEstado, 10000);
}

function arrancarSondeoActividad() {
  clearInterval(temporizadorActividad);
  clearInterval(temporizadorCiclos);
  temporizadorActividad = setInterval(refrescarActividad, 3000);
  temporizadorCiclos = setInterval(actualizarTemporizadorCiclos, 1000);
}

function pararSondeoActividad() {
  clearInterval(temporizadorActividad);
  clearInterval(temporizadorCiclos);
  ciclosWorker = null;
}

function formatearSegundos(seg) {
  if (seg == null || Number.isNaN(seg)) return "—";
  const s = Math.max(0, Math.floor(Number(seg)));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m < 60) return r ? `${m}m ${r}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm ? `${h}h ${rm}m` : `${h}h`;
}

function formatearReloj(seg) {
  const s = Math.max(0, Math.floor(Number(seg) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    const rm = m % 60;
    return `${h}:${String(rm).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }
  return `${m}:${String(r).padStart(2, "0")}`;
}

function cuentaRegresivaCiclo(iso) {
  if (!iso) return { segundos: null, texto: "—", inminente: false };
  const segundos = Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 1000));
  if (segundos <= 0) return { segundos: 0, texto: "Inminente", inminente: true };
  return { segundos, texto: formatearReloj(segundos), inminente: segundos <= 3 };
}

function estadoTemporizadorCiclo(t, worker) {
  if (worker?.envioGlobalPausado || t.envioPausado) {
    return { clase: "ciclo-cuenta ciclo-cuenta--pausa", titulo: "Detenido", meta: t.motivoPausa || worker?.motivoGlobalPausa || "Envío pausado" };
  }
  if (t.enEjecucion) {
    const desde = t.cicloInicio ? Math.floor((Date.now() - new Date(t.cicloInicio).getTime()) / 1000) : 0;
    const modo = t.enModoReintento ? " (reintento)" : "";
    return {
      clase: "ciclo-cuenta ciclo-cuenta--activo",
      titulo: formatearReloj(desde),
      meta: `Ciclo en curso${modo} · ${formatearSegundos(desde)}`,
    };
  }
  const cuenta = cuentaRegresivaCiclo(t.proximoCiclo);
  const hora = t.proximoCiclo ? new Date(t.proximoCiclo).toLocaleTimeString() : "—";
  const ritmo =
    t.proximaEsperaMs != null && t.proximaEsperaMs < 60000
      ? "Ritmo rápido (ciclo anterior exitoso)"
      : t.proximaEsperaMs != null
        ? `Espera ${formatearSegundos(Math.round(t.proximaEsperaMs / 1000))}`
        : "";
  return {
    clase: `ciclo-cuenta${cuenta.inminente ? " ciclo-cuenta--inminente" : ""}${t.enModoReintento ? " ciclo-cuenta--reintento" : ""}`,
    titulo: cuenta.texto,
    meta: [`Próximo: ${hora}`, ritmo].filter(Boolean).join(" · "),
  };
}

function actualizarTemporizadorCiclos() {
  if (!ciclosWorker) return;
  pintarProximosCiclos(ciclosWorker);
}

function pintarProximosCiclos(worker) {
  const el = $("#actividad-ciclos");
  if (!el) return;

  const tenants = worker?.tenants || [];
  if (!tenants.length) {
    el.innerHTML = tablaVacia("No hay bases atendidas configuradas.");
    return;
  }

  let html = renderTablaEncabezado([
    "Base",
    "Estado",
    "Cuenta regresiva / cronómetro",
    "Último ciclo",
    "Modo",
  ]);

  for (const t of tenants) {
    const timer = estadoTemporizadorCiclo(t, worker);
    const pildora = pildoraEstado(t);
    const ultimo = t.ultimoCiclo
      ? `${new Date(t.ultimoCiclo).toLocaleTimeString()} (${formatearSegundos(Math.floor((Date.now() - new Date(t.ultimoCiclo).getTime()) / 1000))} atrás)`
      : "—";
    const modo = t.enModoReintento ? "Reintento automático" : t.enEjecucion ? "Procesando" : "Esperando";

    html += `<tr>
      <td>${escapar(etiquetaBase(t))}</td>
      <td><span class="pildora ${pildora.clase}">${escapar(pildora.texto)}</span></td>
      <td>
        <span class="${timer.clase}">${escapar(timer.titulo)}</span>
        <small class="ciclo-meta">${escapar(timer.meta)}</small>
      </td>
      <td class="num">${escapar(ultimo)}</td>
      <td>${escapar(modo)}</td>
    </tr>`;
  }

  el.innerHTML = `${html}</tbody></table>`;
}

function claseFase(fase) {
  const f = String(fase || "").toUpperCase();
  if (["ENVIANDO"].includes(f)) return "fase fase--activa";
  if (["PREPARANDO", "INICIO"].includes(f)) return "fase fase--prep";
  if (f === "ENVIADO") return "fase fase--ok";
  if (["RECHAZADO", "ERROR"].includes(f)) return "fase fase--error";
  if (["REINTENTAR", "OMITIDO"].includes(f)) return "fase fase--aviso";
  return "fase";
}

function claseResultado(tipo) {
  const t = String(tipo || "").toUpperCase();
  if (t === "ENVIADO") return "resultado resultado--ok";
  if (t === "RECHAZADO") return "resultado resultado--error";
  if (["REINTENTAR", "OMITIDO", "CICLO", "INICIO"].includes(t)) return "resultado resultado--aviso";
  return "resultado";
}

function tablaVacia(mensaje) {
  return `<p class="tabla-actividad__vacio">${escapar(mensaje)}</p>`;
}

function renderTablaEncabezado(cols) {
  return `<table class="tabla"><thead><tr>${cols.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>`;
}

function celdaDocumento(tipodoc, cnsdoc, nFactura) {
  if (cnsdoc == null || cnsdoc === "") return "—";
  const num = String(cnsdoc).trim();
  const tipo = tipodoc === null ? "" : String(tipodoc ?? "FV").trim();
  const factura = nFactura ? `<small class="ayuda">${escapar(nFactura)}</small>` : "";
  const tipoHtml = tipo ? `<span class="doc-copiable__tipo">${escapar(tipo)}</span>` : "";
  return `<span class="doc-copiable" data-cnsdoc="${escapar(num)}">
    ${tipoHtml}
    <span class="doc-copiable__num" title="Seleccionar o copiar">${escapar(num)}</span>
    ${factura}
    <button type="button" class="btn-copiar-doc" title="Copiar ${escapar(num)}">Copiar</button>
  </span>`;
}

async function copiarTexto(texto) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(texto);
    } else {
      const ta = document.createElement("textarea");
      ta.value = texto;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    mostrarAviso(`CNSDOC copiado: ${texto}`, "ok");
  } catch {
    mostrarAviso("No se pudo copiar. Seleccione el número con el mouse.", "aviso");
  }
}

async function refrescarActividad() {
  const resumen = $("#actividad-resumen");
  try {
    const { actividad } = await api("GET", "/api/actividad");
    const { worker, enCurso, eventos, cola, ts } = actividad;

    const procesando = (worker.tenants || []).filter((t) => t.enEjecucion);
    const partes = [];
    if (worker.deteniendo) partes.push("Worker deteniéndose");
    else if (worker.envioGlobalPausado) partes.push("Envío detenido manualmente");
    else if (worker.enEspera) partes.push(worker.enEspera);
    else if (procesando.length) partes.push(`Procesando ${procesando.map((t) => etiquetaBase(t)).join(", ")}`);
    else partes.push("En espera del próximo ciclo");

    if (ts) partes.push(`Actualizado ${new Date(ts).toLocaleTimeString()}`);
    resumen.textContent = partes.join(" · ");

    const esperaEl = $("#actividad-espera");
    if (worker.enEspera) {
      esperaEl.textContent = worker.enEspera;
      esperaEl.classList.remove("oculto");
    } else {
      esperaEl.classList.add("oculto");
    }

    pintarEnCurso(enCurso || []);
    pintarEventos(eventos || []);
    pintarResumenCola(worker.tenants || []);
    pintarCola(cola || {});
    ciclosWorker = worker;
    pintarProximosCiclos(worker);
    actualizarControlesEnvio(worker);
  } catch (err) {
    resumen.textContent = "No se pudo cargar la actividad.";
    mostrarEn("#actividad-espera", err.message, "error");
  }
}

function pintarEnCurso(docs) {
  const el = $("#actividad-en-curso");
  if (!docs.length) {
    el.innerHTML = tablaVacia("Ninguna factura en memoria del worker en este momento.");
    return;
  }

  let html = renderTablaEncabezado(["Base", "Documento", "Tercero", "Fase", "En fase", "Total", "Detalle"]);
  for (const d of docs) {
    html += `<tr>
      <td>${escapar(d.tenant || d.database)}</td>
      <td>${celdaDocumento(d.tipodoc, d.cnsdoc)}</td>
      <td>${escapar(d.razonTercero || "—")}</td>
      <td><span class="${claseFase(d.fase)}">${escapar(d.fase)}</span></td>
      <td class="num">${formatearSegundos(d.segundosEnFase)}</td>
      <td class="num">${formatearSegundos(d.segundosTotal)}</td>
      <td class="detalle">${escapar(d.detalle || "")}</td>
    </tr>`;
  }
  el.innerHTML = `${html}</tbody></table>`;
}

function pintarEventos(eventos) {
  const el = $("#actividad-eventos");
  if (!eventos.length) {
    el.innerHTML = tablaVacia("Aún no hay eventos registrados en esta sesión del microservicio.");
    return;
  }

  let html = renderTablaEncabezado(["Hora", "Base", "Documento", "Tercero", "Resultado", "Cód. SMTP", "Duración", "Detalle"]);
  for (const e of eventos.slice(0, 50)) {
    const hora = e.ts ? new Date(e.ts).toLocaleTimeString() : "—";
    const codigo = e.codigoSmtp ? `${e.codigoSmtp}${e.categoria ? ` · ${e.categoria}` : ""}` : "—";
    html += `<tr>
      <td class="num">${hora}</td>
      <td>${escapar(e.tenant || e.database || "—")}</td>
      <td>${celdaDocumento(null, e.cnsdoc)}</td>
      <td>${escapar(e.razonTercero || "—")}</td>
      <td><span class="${claseResultado(e.tipo)}">${escapar(e.tipo)}</span></td>
      <td class="num" title="${escapar(e.categoria || "")}">${escapar(codigo)}</td>
      <td class="num">${e.duracionSeg != null ? formatearSegundos(e.duracionSeg) : "—"}</td>
      <td class="detalle">${escapar(e.detalle || "")}</td>
    </tr>`;
  }
  el.innerHTML = `${html}</tbody></table>`;
}

function renderResumenColaTenant(t) {
  const partes = [
    `Listos: ${t.pendientes ?? "—"}`,
    `Rechazados: ${t.rechazadosTotales ?? "—"}`,
    `Por reencolar: ${t.pendientesReencolar ?? "—"}`,
  ];
  if (t.colaActivos != null || t.colaRechazados != null) {
    partes.push(`Cola activa: ${t.colaActivos ?? 0}`, `Cola rechaz.: ${t.colaRechazados ?? 0}`);
  }
  return partes.join(" · ");
}

function pintarResumenCola(tenants) {
  const el = $("#actividad-cola-resumen");
  if (!el) return;

  const lista = tenants || [];
  if (!lista.length) {
    el.innerHTML = tablaVacia("Sin bases atendidas configuradas.");
    return;
  }

  let html = renderTablaEncabezado([
    "Base",
    "Listos enviar",
    "Rechazados totales",
    "Por reencolar",
    "Cola activa",
    "Cola rechaz.",
    "Reintento",
    "Pendiente cola",
  ]);
  for (const t of lista) {
    html += `<tr>
      <td>${escapar(etiquetaBase(t))}</td>
      <td class="num">${t.pendientes ?? "—"}</td>
      <td class="num">${t.rechazadosTotales ?? "—"}</td>
      <td class="num">${t.pendientesReencolar ?? "—"}</td>
      <td class="num">${t.colaActivos ?? "—"}</td>
      <td class="num">${t.colaRechazados ?? "—"}</td>
      <td class="num">${t.colaReintento ?? "—"}</td>
      <td class="num">${t.colaPendiente ?? "—"}</td>
    </tr>`;
  }
  el.innerHTML = `${html}</tbody></table>`;
}

function pintarCola(colaPorTenant) {
  const activosEl = $("#actividad-cola-activos");
  const recientesEl = $("#actividad-cola-recientes");
  const entradas = Object.entries(colaPorTenant);

  if (!entradas.length) {
    activosEl.innerHTML = tablaVacia("No hay bases atendidas configuradas.");
    recientesEl.innerHTML = tablaVacia("—");
    return;
  }

  const filasActivos = [];
  const filasRecientes = [];

  for (const [, info] of entradas) {
    if (info.error) {
      filasActivos.push({ base: etiquetaBase(info), error: info.error });
      continue;
    }
    if (info.sinCola) {
      filasActivos.push({ base: etiquetaBase(info), sinCola: true });
      continue;
    }
    for (const f of info.activos || []) {
      filasActivos.push({ base: etiquetaBase(info), ...f });
    }
    for (const f of info.recientes || []) {
      filasRecientes.push({ base: etiquetaBase(info), ...f });
    }
  }

  if (!filasActivos.length) {
    activosEl.innerHTML = tablaVacia("No hay filas activas en FTR_MAIL_COLA (En cola, Preparando, Enviando o Manual).");
  } else {
    let html = renderTablaEncabezado([
      "Base",
      "Documento",
      "Tercero",
      "Estado",
      "En estado",
      "Factura",
      "Intentos",
      "Próx. reintento",
      "Mensaje",
    ]);
    for (const f of filasActivos) {
      if (f.error) {
        html += `<tr><td>${escapar(f.base)}</td><td colspan="8" class="detalle">${escapar(f.error)}</td></tr>`;
        continue;
      }
      if (f.sinCola) {
        html += `<tr><td>${escapar(f.base)}</td><td colspan="8" class="detalle">Falta tabla FTR_MAIL_COLA en esta base.</td></tr>`;
        continue;
      }
      const espera =
        f.SEGUNDOS_ESPERA == null
          ? "—"
          : Number(f.SEGUNDOS_ESPERA) <= 0
            ? "Ya"
            : formatearSegundos(f.SEGUNDOS_ESPERA);
      const faseEstado = f.ESTADO === 3 ? "ENVIANDO" : f.ESTADO === 2 ? "PREPARANDO" : "INICIO";
      html += `<tr>
        <td>${escapar(f.base)}</td>
        <td>${celdaDocumento(f.TIPODOC, f.CNSDOC, f.N_FACTURA)}</td>
        <td>${escapar(f.RAZON_TERCERO || "—")}</td>
        <td><span class="${claseFase(faseEstado)}">${escapar(f.ESTADO_TEXTO)}</span></td>
        <td class="num">${formatearSegundos(f.SEGUNDOS_EN_ESTADO)}</td>
        <td>${escapar(f.N_FACTURA || "—")}</td>
        <td class="num">${f.INTENTOS ?? "—"}</td>
        <td class="num">${espera}</td>
        <td class="detalle">${escapar(f.MENSAJE || "")}</td>
      </tr>`;
    }
    activosEl.innerHTML = `${html}</tbody></table>`;
  }

  if (!filasRecientes.length) {
    recientesEl.innerHTML = tablaVacia("Sin rechazos, reintentos ni pendientes recientes (últimas 12 h).");
  } else {
    let html = renderTablaEncabezado([
      "Base",
      "Documento",
      "Tercero",
      "Estado",
      "Hace",
      "Intentos",
      "Próx. reintento",
      "Mensaje",
    ]);
    for (const f of filasRecientes.slice(0, 60)) {
      const espera =
        f.SEGUNDOS_ESPERA == null
          ? "—"
          : Number(f.SEGUNDOS_ESPERA) <= 0
            ? "Ya"
            : formatearSegundos(f.SEGUNDOS_ESPERA);
      html += `<tr>
        <td>${escapar(f.base)}</td>
        <td>${celdaDocumento(f.TIPODOC, f.CNSDOC, f.N_FACTURA)}</td>
        <td>${escapar(f.RAZON_TERCERO || "—")}</td>
        <td><span class="${claseResultado(f.ESTADO === 5 ? "RECHAZADO" : f.ESTADO === 4 ? "REINTENTAR" : "OMITIDO")}">${escapar(f.ESTADO_TEXTO)}</span></td>
        <td class="num">${formatearSegundos(f.SEGUNDOS_EN_ESTADO)}</td>
        <td class="num">${f.INTENTOS ?? "—"}</td>
        <td class="num">${espera}</td>
        <td class="detalle">${escapar(f.MENSAJE || "")}</td>
      </tr>`;
    }
    recientesEl.innerHTML = `${html}</tbody></table>`;
  }
}

function leerFormularioServidor() {
  const f = $("#form-servidor");
  const fd = new FormData(f);
  const clave = String(fd.get("password") || "");
  return {
    id: fd.get("id") || undefined,
    servidorId: fd.get("id") || undefined,
    nombre: String(fd.get("nombre") || "").trim(),
    server: String(fd.get("server") || "").trim(),
    port: Number(fd.get("port")) || 1433,
    user: String(fd.get("user") || "").trim(),
    password: clave || "__GUARDADA__",
    trustServerCertificate: fd.get("trustServerCertificate") === "on",
    encrypt: fd.get("encrypt") === "on",
  };
}

function leerProgramacionDesdeForm(form) {
  return {
    intervaloMin: Number(form["programacion.intervaloMin"]?.value) || 5,
    intervaloPrioridadSeg: Number(form["programacion.intervaloPrioridadSeg"]?.value) || 60,
    lote: Number(form["programacion.lote"]?.value) || 20,
    horaInicio: form["programacion.horaInicio"]?.value || "00:00",
    horaFin: form["programacion.horaFin"]?.value || "23:59",
    maxIntentos: Number(form["programacion.maxIntentos"]?.value) || 5,
    watchdogMin: Number(form["programacion.watchdogMin"]?.value) || 90,
    reintentosActivos: !!form["programacion.reintentosActivos"]?.checked,
    loteReintento: Number(form["programacion.loteReintento"]?.value) || 5,
    pausaEntreEnviosReintentoMs: Number(form["programacion.pausaEntreEnviosReintentoMs"]?.value) || 4000,
    pausaReintentoSeg: Number(form["programacion.pausaReintentoSeg"]?.value) || 60,
    cadaVerificarNuevos: Number(form["programacion.cadaVerificarNuevos"]?.value) || 10,
    dias: $$("[data-dia]", form)
      .filter((c) => c.checked)
      .map((c) => Number(c.dataset.dia)),
  };
}

function llenarProgramacionEnForm(form, programacion = {}) {
  const p = programacion || {};
  if (form["programacion.intervaloMin"]) form["programacion.intervaloMin"].value = p.intervaloMin ?? 5;
  if (form["programacion.intervaloPrioridadSeg"]) form["programacion.intervaloPrioridadSeg"].value = p.intervaloPrioridadSeg ?? 60;
  if (form["programacion.lote"]) form["programacion.lote"].value = p.lote ?? 20;
  if (form["programacion.horaInicio"]) form["programacion.horaInicio"].value = p.horaInicio || "00:00";
  if (form["programacion.horaFin"]) form["programacion.horaFin"].value = p.horaFin || "23:59";
  if (form["programacion.maxIntentos"]) form["programacion.maxIntentos"].value = p.maxIntentos ?? 5;
  if (form["programacion.watchdogMin"]) form["programacion.watchdogMin"].value = p.watchdogMin ?? 90;
  if (form["programacion.reintentosActivos"]) form["programacion.reintentosActivos"].checked = p.reintentosActivos !== false;
  if (form["programacion.loteReintento"]) form["programacion.loteReintento"].value = p.loteReintento ?? 5;
  if (form["programacion.pausaEntreEnviosReintentoMs"]) {
    form["programacion.pausaEntreEnviosReintentoMs"].value = p.pausaEntreEnviosReintentoMs ?? 4000;
  }
  if (form["programacion.pausaReintentoSeg"]) form["programacion.pausaReintentoSeg"].value = p.pausaReintentoSeg ?? 60;
  if (form["programacion.cadaVerificarNuevos"]) form["programacion.cadaVerificarNuevos"].value = p.cadaVerificarNuevos ?? 10;
  const dias = p.dias ?? [0, 1, 2, 3, 4, 5, 6];
  $$("[data-dia]", form).forEach((c) => (c.checked = dias.includes(Number(c.dataset.dia))));
}

function leerDocumentosDesdeForm(form) {
  return {
    enviarFV: !!form.doc_enviarFV?.checked,
    enviarNC: !!form.doc_enviarNC?.checked,
    enviarND: !!form.doc_enviarND?.checked,
    prioridadFV: Number(form.doc_prioridadFV?.value) || 1,
    prioridadNC: Number(form.doc_prioridadNC?.value) || 2,
    prioridadND: Number(form.doc_prioridadND?.value) || 3,
    ncFacturaDesde: form.doc_ncFacturaDesde?.value || "",
  };
}

function llenarDocumentosEnForm(form, documentos = {}) {
  const d = documentos || {};
  if (form.doc_enviarFV) form.doc_enviarFV.checked = d.enviarFV !== false;
  if (form.doc_enviarNC) form.doc_enviarNC.checked = d.enviarNC !== false;
  if (form.doc_enviarND) form.doc_enviarND.checked = d.enviarND !== false;
  if (form.doc_prioridadFV) form.doc_prioridadFV.value = d.prioridadFV ?? 1;
  if (form.doc_prioridadNC) form.doc_prioridadNC.value = d.prioridadNC ?? 2;
  if (form.doc_prioridadND) form.doc_prioridadND.value = d.prioridadND ?? 3;
  if (form.doc_ncFacturaDesde) form.doc_ncFacturaDesde.value = d.ncFacturaDesde || "";
  actualizarVisibilidadNcFecha(form);
}

function actualizarVisibilidadNcFecha(form) {
  const bloque = $("#tenant-nc-fecha");
  if (!bloque) return;
  bloque.classList.toggle("oculto", !form.doc_enviarNC?.checked);
}

function resumenDocumentos(t) {
  const d = t.documentos || {};
  const filas = [];
  if (d.enviarFV !== false) filas.push({ tipo: "FV", p: d.prioridadFV ?? 1 });
  if (d.enviarNC !== false) filas.push({ tipo: "NC", p: d.prioridadNC ?? 2 });
  if (d.enviarND !== false) filas.push({ tipo: "ND", p: d.prioridadND ?? 3 });
  if (!filas.length) return "Ningún documento";
  filas.sort((a, b) => a.p - b.p);
  let txt = filas.map((f) => `${f.tipo}(${f.p})`).join(" → ");
  if (d.enviarNC !== false && d.ncFacturaDesde) txt += ` · NC desde ${d.ncFacturaDesde}`;
  return txt;
}

async function consultarEntorno(database, servidorId) {
  const el = $("#tenant-entorno");
  if (!database || !servidorId) {
    el.classList.add("oculto");
    el.textContent = "";
    return null;
  }
  try {
    const { entorno } = await api("POST", "/api/tenants/entorno", { database, servidorId });
    if (entorno.ES_PRODUCCION) {
      el.className = "alerta alerta--ok";
      el.textContent = `Base de PRODUCCIÓN (${entorno.DB_ACTUAL}). Los correos se envían al tercero real (TER).`;
    } else {
      el.className = "alerta alerta--aviso";
      el.textContent = `Base de PRUEBAS (${entorno.DB_ACTUAL}). BDATA_PRODUCCION=${entorno.BDATA_PRODUCCION || "—"}. Todos los correos se redirigen al correo de pruebas.`;
    }
    el.classList.remove("oculto");
    return entorno;
  } catch (e) {
    el.className = "alerta alerta--error";
    el.textContent = e.message;
    el.classList.remove("oculto");
    return null;
  }
}

function correoDesdeForm(form) {
  const fd = new FormData(form);
  const correo = {
    modoEnvio: fd.get("smtp_modoEnvio") || "smtp",
    host: fd.get("smtp_host") || "",
    port: Number(fd.get("smtp_port")) || 587,
    user: fd.get("smtp_user") || "",
    from: fd.get("smtp_from") || "",
    fromName: fd.get("smtp_fromName") || "",
    plantillaHtml: fd.get("smtp_plantillaHtml") || "templates/correo.html",
    destinoPruebas: fd.get("smtp_destinoPruebas") || "",
    correoResponsable: fd.get("smtp_correoResponsable") || "",
    mailtrapSandboxId: fd.get("smtp_mailtrapSandboxId") || "",
    secure: fd.get("smtp_secure") === "on",
    adjuntarXml: fd.get("smtp_adjuntarXml") === "on",
  };
  const pwd = fd.get("smtp_password");
  if (pwd) correo.password = pwd;
  const token = fd.get("smtp_mailtrapToken");
  if (token) correo.mailtrapToken = token;
  if (String(correo.host || "").toLowerCase().includes("live.smtp.mailtrap.io")) {
    correo.user = "api";
  }
  return correo;
}

function actualizarVisibilidadModoCorreo(form) {
  const modo = form.smtp_modoEnvio?.value || "smtp";
  const esMailtrap = modo === "mailtrap";
  $("#tenant-correo-smtp")?.classList.toggle("oculto", esMailtrap);
  $("#tenant-correo-mailtrap")?.classList.toggle("oculto", !esMailtrap);
}

function llenarCorreoEnForm(form, correo = {}, { tieneClaveGuardada = false, tieneTokenGuardado = false } = {}) {
  form.smtp_modoEnvio.value = correo.modoEnvio === "mailtrap" ? "mailtrap" : "smtp";
  form.smtp_host.value = correo.host || "";
  form.smtp_port.value = correo.port ?? 587;
  form.smtp_user.value = correo.user || "";
  form.smtp_password.value = "";
  form.smtp_password.placeholder = tieneClaveGuardada
    ? "Vuelva a escribirla para probar"
    : "Obligatoria al probar o guardar";
  form.smtp_mailtrapToken.value = "";
  form.smtp_mailtrapToken.placeholder = tieneTokenGuardado
    ? "Token guardado — escríbalo de nuevo para probar"
    : "Token de Mailtrap";
  form.smtp_mailtrapSandboxId.value = correo.mailtrapSandboxId || "";
  form.smtp_from.value = correo.from || "";
  form.smtp_fromName.value = correo.fromName || "";
  form.smtp_plantillaHtml.value = correo.plantillaHtml || "templates/correo.html";
  form.smtp_destinoPruebas.value = correo.destinoPruebas || "";
  form.smtp_correoResponsable.value = correo.correoResponsable || "";
  form.smtp_secure.checked = !!correo.secure;
  form.smtp_adjuntarXml.checked = correo.adjuntarXml !== false;
  actualizarVisibilidadModoCorreo(form);
}

async function cargarBasesEnSelect(selectEl, valorActual = "", servidorId = "") {
  selectEl.innerHTML = '<option value="">Cargando bases…</option>';
  selectEl.disabled = true;

  try {
    if (!servidorId) throw new Error("Seleccione un servidor SQL.");
    const { bases } = await api("POST", "/api/bases", { servidorId });
    if (!bases.length) {
      selectEl.innerHTML = '<option value="">No hay bases disponibles</option>';
      return [];
    }

    selectEl.innerHTML =
      '<option value="">— Seleccione una base —</option>' +
      bases
        .map((b) => `<option value="${escapar(b)}"${b === valorActual ? " selected" : ""}>${escapar(b)}</option>`)
        .join("");

    if (valorActual && !bases.includes(valorActual)) {
      selectEl.innerHTML += `<option value="${escapar(valorActual)}" selected>${escapar(valorActual)}</option>`;
    }
    return bases;
  } finally {
    selectEl.disabled = false;
  }
}

async function cargarEstado() {
  const { estado } = await api("GET", "/api/estado");
  actualizarControlesEnvio(estado);
  $("#estado-arranque").textContent = estado.arrancado
    ? `Worker activo desde ${new Date(estado.arrancado).toLocaleString()}`
    : "Worker en espera";

  const espera = $("#estado-espera");
  if (estado.enEspera) {
    espera.textContent = estado.enEspera;
    espera.classList.remove("oculto");
  } else espera.classList.add("oculto");

  const cont = $("#estado-tenants");
  cont.innerHTML = "";
  for (const t of estado.tenants || []) {
    const bloques = avisosEstadoTenant(t);
    const pildora = pildoraEstado(t);
    const div = document.createElement("article");
    div.className = "ficha estado-tenant";
    div.innerHTML = `
      <div class="ficha__cabecera">
        <h3>${escapar(t.nombre)} <small>${escapar(t.servidor || "SQL")} / ${escapar(t.database)}</small></h3>
        <span class="pildora ${pildora.clase}">${escapar(pildora.texto)}</span>
      </div>
      ${renderAvisosEstado(bloques)}
      <dl class="ficha__datos">
        <dt>Listos para enviar</dt><dd>${t.pendientes ?? "—"}</dd>
        <dt>Rechazados totales</dt><dd>${t.rechazadosTotales ?? "—"}</dd>
        <dt>Por reencolar</dt><dd>${t.pendientesReencolar ?? "—"}</dd>
        <dt>Enviados (sesión)</dt><dd>${t.totales?.enviados ?? 0}</dd>
        <dt>Rechazados (sesión)</dt><dd>${t.totales?.rechazados ?? 0}</dd>
        <dt>Último ciclo</dt><dd>${t.ultimoCiclo ? new Date(t.ultimoCiclo).toLocaleString() : "—"}</dd>
      </dl>
      ${(t.rechazadosTotales ?? 0) > 0 || (t.pendientesReencolar ?? 0) > 0 ? `<p class="ayuda">${escapar(renderResumenColaTenant(t))}</p>` : ""}
      <div class="ficha__acciones">
        <button class="btn" data-ciclo="${t.id}">Forzar ciclo</button>
        ${t.envioPausado ? `<button class="btn btn--primario" data-reanudar="${t.id}">Reanudar envíos</button>` : ""}
      </div>
    `;
    div.querySelector("[data-ciclo]").onclick = async () => {
      await api("POST", `/api/tenants/${t.id}/ciclo`);
      mostrarAviso("Ciclo ejecutado");
      cargarEstado();
    };
    const btnReanudar = div.querySelector("[data-reanudar]");
    if (btnReanudar) {
      btnReanudar.onclick = () => reanudarEnvioTenant(t.id);
    }
    cont.appendChild(div);
  }
}

function llenarForm(form, datos) {
  for (const el of form.elements) {
    if (!el.name || datos[el.name] === undefined) continue;
    if (el.type === "checkbox") el.checked = !!datos[el.name];
    else el.value = datos[el.name] === "__GUARDADA__" ? "" : datos[el.name] ?? "";
  }
}

function tarjetaBase(t) {
  const smtp = t.correo?.modoEnvio === "mailtrap"
    ? `Mailtrap sandbox ${t.correo.mailtrapSandboxId || "—"}`
    : t.correo?.host ? `${t.correo.host}:${t.correo.port || 587}` : "Sin correo";
  const div = document.createElement("article");
  div.className = "tarjeta";
  div.innerHTML = `
    <h3>${escapar(t.nombre)} <small>${escapar(t.database)}</small></h3>
    <p>NIT: ${escapar(t.nit)} · ${t.activo !== false ? "Activo" : "Inactivo"}</p>
    <p class="ayuda">SMTP: ${escapar(smtp)} · Pruebas: ${escapar(t.correo?.destinoPruebas || "—")} · Responsable: ${escapar(t.correo?.correoResponsable || "—")} · Envío: ${escapar(resumenDocumentos(t))}${t.logo ? " · Logo propio" : ""}${t.envioPausado ? " · Envío detenido" : ""}</p>
    <button class="btn" data-edit="${t.id}">Editar</button>
    <button class="btn btn--texto" data-del="${t.id}">Eliminar</button>
  `;
  div.querySelector("[data-edit]").onclick = () => abrirTenant(t);
  div.querySelector("[data-del]").onclick = async () => {
    if (!confirm(`Eliminar ${t.nombre}?`)) return;
    await api("DELETE", `/api/tenants/${t.id}`);
    await refrescarConfig();
  };
  return div;
}

function renderServidores() {
  const cont = $("#lista-servidores");
  if (!cont) return;
  cont.innerHTML = "";
  const lista = config.servidores || [];
  if (!lista.length) {
    cont.innerHTML = `<p class="ayuda">Todavía no hay servidores. Agregue el primero para poder atender bases.</p>`;
    return;
  }
  for (const s of lista) {
    const n = (config.tenants || []).filter((t) => t.servidorId === s.id).length;
    const div = document.createElement("article");
    div.className = "tarjeta";
    div.innerHTML = `
      <h3>${escapar(s.nombre)} <small>${escapar(s.server)}:${s.port || 1433}</small></h3>
      <p>Usuario: ${escapar(s.user)} · ${n} base(s)</p>
      <button class="btn" data-edit="${s.id}">Editar</button>
      <button class="btn btn--texto" data-del="${s.id}">Eliminar</button>
    `;
    div.querySelector("[data-edit]").onclick = () => abrirServidor(s);
    div.querySelector("[data-del]").onclick = async () => {
      if (!confirm(`Eliminar el servidor ${s.nombre}?`)) return;
      await api("DELETE", `/api/servidores/${s.id}`);
      await refrescarConfig();
      mostrarAviso("Servidor eliminado.");
    };
    cont.appendChild(div);
  }
}

function renderTenants() {
  const cont = $("#lista-tenants");
  cont.innerHTML = "";
  const servidores = config.servidores || [];
  const tenants = config.tenants || [];
  if (!servidores.length) {
    cont.innerHTML = `<p class="ayuda">Agregue un servidor SQL antes de registrar bases.</p>`;
    return;
  }
  for (const s of servidores) {
    const sec = document.createElement("section");
    sec.className = "grupo-servidor";
    sec.innerHTML = `<h3>${escapar(s.nombre)} <small>${escapar(s.server)}:${s.port || 1433}</small></h3>`;
    const bases = tenants.filter((t) => t.servidorId === s.id);
    if (!bases.length) sec.insertAdjacentHTML("beforeend", `<p class="ayuda">Sin bases en este servidor.</p>`);
    for (const t of bases) sec.appendChild(tarjetaBase(t));
    cont.appendChild(sec);
  }
  const huerfanas = tenants.filter((t) => !servidores.some((s) => s.id === t.servidorId));
  if (huerfanas.length) {
    const sec = document.createElement("section");
    sec.className = "grupo-servidor";
    sec.innerHTML = `<h3>Sin servidor asignado</h3>`;
    for (const t of huerfanas) sec.appendChild(tarjetaBase(t));
    cont.appendChild(sec);
  }
}

function abrirServidor(s = null) {
  const form = $("#form-servidor");
  form.reset();
  mostrarEn("#servidor-error", null);
  $("#servidor-titulo").textContent = s ? "Editar servidor" : "Nuevo servidor";
  form.port.value = 1433;
  form.trustServerCertificate.checked = true;
  form.password.placeholder = "Obligatoria";
  if (s) {
    form.id.value = s.id;
    form.nombre.value = s.nombre || "";
    form.server.value = s.server || "";
    form.port.value = s.port || 1433;
    form.user.value = s.user || "";
    form.password.value = "";
    form.password.placeholder = s.password ? "Sin cambios" : "Obligatoria";
    form.trustServerCertificate.checked = s.trustServerCertificate !== false;
    form.encrypt.checked = !!s.encrypt;
  }
  $("#dialog-servidor").showModal();
}

function llenarSelectServidores(valor = "", bloquear = false) {
  const select = $("#tenant-servidor");
  const lista = config?.servidores || [];
  select.innerHTML =
    `<option value="">— Seleccione un servidor —</option>` +
    lista
      .map(
        (s) =>
          `<option value="${escapar(s.id)}"${s.id === valor ? " selected" : ""}>${escapar(s.nombre)} · ${escapar(s.server)}</option>`
      )
      .join("");
  select.disabled = bloquear;
  return select;
}

async function abrirTenant(t = null) {
  const form = $("#form-tenant");
  const sel = $("#tenant-database");
  const btnListar = $("#btn-listar-bases");

  form.reset();
  logoPendiente = null;
  $("#tenant-logo-file").value = "";
  mostrarEn("#tenant-error", null);
  $("#tenant-titulo").textContent = t ? "Editar base" : "Nueva base";

  if (t) {
    form.id.value = t.id;
    form.nombre.value = t.nombre;
    llenarSelectServidores(t.servidorId, true);
    sel.innerHTML = `<option value="${escapar(t.database)}" selected>${escapar(t.database)}</option>`;
    sel.disabled = true;
    btnListar.style.display = "none";
    form.nit.value = t.nit;
    form.activo.checked = t.activo !== false;
    llenarProgramacionEnForm(form, t.programacion);
    llenarDocumentosEnForm(form, t.documentos);
    llenarCorreoEnForm(form, t.correo, {
      tieneClaveGuardada: !!t.correo?.password,
      tieneTokenGuardado: !!t.correo?.mailtrapToken,
    });
    mostrarLogoPreview(t.id, !!t.logo);
    await consultarEntorno(t.database, t.servidorId);
  } else {
    form.id.value = "";
    const servidores = config?.servidores || [];
    llenarSelectServidores(servidores.length === 1 ? servidores[0].id : "", false);
    sel.disabled = false;
    btnListar.style.display = "";
    llenarProgramacionEnForm(form, {});
    llenarDocumentosEnForm(form, {});
    llenarCorreoEnForm(form, {});
    mostrarLogoPreview(null, false);
    $("#tenant-entorno").classList.add("oculto");

    if (!servidores.length) {
      mostrarEn("#tenant-error", "Agregue y guarde primero un servidor SQL.", "error");
    } else if (servidores.length === 1) {
      try {
        const bases = await cargarBasesEnSelect(sel, "", servidores[0].id);
        mostrarEn("#tenant-error", `${bases.length} base(s) disponibles en ${servidores[0].nombre}.`, "ok");
      } catch (e) {
        mostrarEn("#tenant-error", e.message, "error");
      }
    } else {
      sel.innerHTML = `<option value="">— Elija primero el servidor —</option>`;
      mostrarEn("#tenant-error", "Elija el servidor para ver sus bases.", "aviso");
    }
  }

  $("#dialog-tenant").showModal();
}

async function refrescarConfig() {
  const r = await api("GET", "/api/config");
  config = r.config;
  renderServidores();
  renderTenants();
}

async function iniciar() {
  const ini = await api("GET", "/api/estado-inicial");
  $("#cargando").classList.add("oculto");

  if (!ini.autenticado) {
    $("#acceso").classList.remove("oculto");
    $("#acceso-intro").textContent = ini.configurado
      ? "Ingrese con su usuario administrador."
      : "Primer arranque: cree el usuario administrador.";
    $("#acceso-confirmar").classList.toggle("oculto", ini.configurado);
    $("#acceso-boton").textContent = ini.configurado ? "Entrar" : "Instalar";
    return;
  }

  $("#panel").classList.remove("oculto");
  $("#pie-usuario").textContent = ini.usuario;
  await refrescarConfig();
  await cargarEstado();
  arrancarSondeo();
}

document.addEventListener("DOMContentLoaded", () => {
  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".btn-copiar-doc");
    if (!btn) return;
    e.preventDefault();
    const cns = btn.closest(".doc-copiable")?.dataset?.cnsdoc;
    if (cns) copiarTexto(cns);
  });

  $$(".nav__item").forEach((btn) =>
    btn.addEventListener("click", () => {
      cambiarVista(btn.dataset.vista);

      if (btn.dataset.vista === "estado") {
        cargarEstado();
        arrancarSondeo();
        pararSondeoActividad();
      } else if (btn.dataset.vista === "actividad") {
        clearInterval(temporizadorEstado);
        refrescarActividad();
        arrancarSondeoActividad();
      } else {
        clearInterval(temporizadorEstado);
        pararSondeoActividad();
      }
    })
  );

  $("#form-acceso").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const body = { usuario: fd.get("usuario"), clave: fd.get("clave") };
      if ($("#acceso-confirmar").classList.contains("oculto")) await api("POST", "/api/login", body);
      else {
        if (fd.get("clave") !== fd.get("confirmar")) throw new Error("Las claves no coinciden.");
        await api("POST", "/api/instalar", body);
      }
      location.reload();
    } catch (err) {
      const el = $("#acceso-error");
      el.textContent = err.message;
      el.classList.remove("oculto");
    }
  };

  $("#btn-salir").onclick = async () => {
    await api("POST", "/api/logout");
    location.reload();
  };

  $("#btn-refrescar").onclick = () => cargarEstado();
  $("#btn-refrescar-actividad")?.addEventListener("click", () => refrescarActividad());
  $("#btn-pausar-envio")?.addEventListener("click", () => pausarEnvios());
  $("#btn-reanudar-envio")?.addEventListener("click", () => reanudarEnvios());
  $("#btn-pausar-envio-act")?.addEventListener("click", () => pausarEnvios());
  $("#btn-reanudar-envio-act")?.addEventListener("click", () => reanudarEnvios());

  $("#btn-nuevo-servidor").onclick = () => abrirServidor();
  $("#servidor-cancelar").onclick = () => $("#dialog-servidor").close();
  $("#servidor-cancelar-header").onclick = () => $("#dialog-servidor").close();

  $("#form-servidor").onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('[type="submit"]');
    btn.disabled = true;
    mostrarEn("#servidor-error", "Probando conexión antes de guardar…", "aviso");
    try {
      const datos = leerFormularioServidor();
      if (!datos.id && (!datos.password || datos.password === "__GUARDADA__")) {
        throw new Error("La clave SQL es obligatoria.");
      }
      const resultado = (await api("POST", "/api/probar-conexion", datos)).resultado;
      const guardado = datos.id
        ? await api("PUT", `/api/servidores/${datos.id}`, datos)
        : await api("POST", "/api/servidores", datos);
      if (guardado.config) config = guardado.config;
      $("#dialog-servidor").close();
      await refrescarConfig();
      mostrarAviso(`Servidor guardado. Conectado a ${resultado.BASE}.`);
    } catch (err) {
      mostrarEn("#servidor-error", err.message, "error");
    } finally {
      btn.disabled = false;
    }
  };

  $("#btn-probar-sql").onclick = async (e) => {
    const btn = e.target;
    btn.disabled = true;
    mostrarEn("#servidor-error", "Probando conexión…", "aviso");
    try {
      const datos = leerFormularioServidor();
      const { resultado } = await api("POST", "/api/probar-conexion", datos);
      mostrarEn(
        "#servidor-error",
        `Conexión correcta con ${resultado.BASE}. ${String(resultado.VERSION || "").split("\n")[0]}`,
        "ok"
      );
    } catch (err) {
      mostrarEn("#servidor-error", err.message, "error");
    } finally {
      btn.disabled = false;
    }
  };

  $("#btn-listar-bases").onclick = async (e) => {
    const btn = e.target;
    btn.disabled = true;
    const servidorId = $("#tenant-servidor").value;
    mostrarEn("#tenant-error", "Consultando bases del servidor…", "aviso");
    try {
      const bases = await cargarBasesEnSelect($("#tenant-database"), "", servidorId);
      mostrarEn("#tenant-error", `${bases.length} base(s) encontrada(s).`, "ok");
    } catch (err) {
      mostrarEn("#tenant-error", err.message, "error");
    } finally {
      btn.disabled = false;
    }
  };

  $("#tenant-servidor").onchange = async () => {
    const servidorId = $("#tenant-servidor").value;
    if ($("#form-tenant").id.value) return;
    if (!servidorId) {
      $("#tenant-database").innerHTML = `<option value="">— Elija primero el servidor —</option>`;
      await consultarEntorno("", "");
      return;
    }
    try {
      const bases = await cargarBasesEnSelect($("#tenant-database"), "", servidorId);
      mostrarEn("#tenant-error", `${bases.length} base(s) en este servidor.`, "ok");
    } catch (err) {
      mostrarEn("#tenant-error", err.message, "error");
    }
  };

  $("#tenant-database").onchange = async () => {
    await consultarEntorno($("#tenant-database").value, $("#tenant-servidor").value);
  };

  const formTenant = $("#form-tenant");
  formTenant.doc_enviarNC?.addEventListener("change", () => actualizarVisibilidadNcFecha(formTenant));
  formTenant.smtp_modoEnvio?.addEventListener("change", () => actualizarVisibilidadModoCorreo(formTenant));

  $("#btn-nuevo-tenant").onclick = () => abrirTenant();
  $("#tenant-cancelar").onclick = () => $("#dialog-tenant").close();
  $("#tenant-cancelar-header").onclick = () => $("#dialog-tenant").close();

  $("#tenant-logo-file").onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      mostrarEn("#tenant-error", "El logo no puede superar 2 MB.", "error");
      e.target.value = "";
      return;
    }
    try {
      logoPendiente = await leerArchivoComoDataUrl(file);
      mostrarLogoPreview(null, false, logoPendiente);
    } catch (err) {
      mostrarEn("#tenant-error", err.message, "error");
    }
  };

  $("#tenant-logo-quitar").onclick = async () => {
    const id = $("#form-tenant").id.value;
    logoPendiente = null;
    $("#tenant-logo-file").value = "";
    try {
      if (id && config.tenants.find((t) => t.id === id)?.logo) {
        await api("DELETE", `/api/tenants/${id}/logo`);
        await refrescarConfig();
      }
      mostrarLogoPreview(id, false);
    } catch (err) {
      mostrarEn("#tenant-error", err.message, "error");
    }
  };

  $("#tenant-probar-correo").onclick = async () => {
    const form = $("#form-tenant");
    const btn = $("#tenant-probar-correo");
    btn.disabled = true;
    mostrarEn("#tenant-error", "Enviando correo de prueba…", "aviso");

    try {
      const fd = new FormData(form);
      const id = fd.get("id");
      const actual = id ? config.tenants.find((x) => x.id === id) : null;
      const database = actual?.database || fd.get("database");
      const servidorId = actual?.servidorId || fd.get("servidorId");
      if (!servidorId) throw new Error("Seleccione el servidor SQL.");
      if (!database) throw new Error("Seleccione una base de datos.");

      const correo = correoDesdeForm(form);
      const esMailtrap = correo.modoEnvio === "mailtrap";
      if (!esMailtrap && !correo.host) throw new Error("Configure el host SMTP.");
      if (esMailtrap && !correo.mailtrapSandboxId) throw new Error("Indique el Sandbox ID de Mailtrap.");
      if (!correo.destinoPruebas) throw new Error("Indique el correo de pruebas.");
      if (!esMailtrap && correo.user && !correo.password && !id) {
        throw new Error("Indique la clave SMTP para probar el correo.");
      }
      if (esMailtrap && !correo.mailtrapToken && !id) {
        throw new Error("Indique el token Mailtrap para probar el correo.");
      }

      const control = new AbortController();
      const espera = setTimeout(() => control.abort(), 90000);

      let r;
      try {
        r = await api("POST", "/api/probar-correo", {
          database,
          servidorId,
          tenantId: id || undefined,
          nombre: fd.get("nombre") || database,
          correo,
        }, control.signal);
      } finally {
        clearTimeout(espera);
      }

      mostrarEn("#tenant-error", `${r.mensaje} Si aún no guardó, pulse Guardar para que el worker use esta configuración.`, "ok");
    } catch (e) {
      const msg =
        e.name === "AbortError"
          ? "La prueba tardó demasiado. Revise si el correo llegó; si no, intente de nuevo."
          : e.message;
      mostrarEn("#tenant-error", msg, "error");
    } finally {
      btn.disabled = false;
    }
  };

  $("#form-tenant").onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target;
    const btn = form.querySelector('[type="submit"]');
    btn.disabled = true;
    mostrarEn("#tenant-error", "Guardando…", "aviso");

    try {
      const fd = new FormData(form);
      const id = fd.get("id");
      const actual = id ? config.tenants.find((x) => x.id === id) : null;
      const database = actual?.database || fd.get("database");
      const servidorId = actual?.servidorId || fd.get("servidorId");

      if (!servidorId) throw new Error("Seleccione el servidor SQL.");
      if (!database) throw new Error("Seleccione una base de datos.");

      const programacion = leerProgramacionDesdeForm(form);
      if (!programacion.dias.length) throw new Error("Seleccione al menos un día de la semana.");

      const documentos = leerDocumentosDesdeForm(form);
      if (!documentos.enviarFV && !documentos.enviarNC && !documentos.enviarND) {
        throw new Error("Seleccione al menos un tipo de documento a enviar.");
      }
      const prioridadesActivas = [];
      if (documentos.enviarFV) prioridadesActivas.push(documentos.prioridadFV);
      if (documentos.enviarNC) prioridadesActivas.push(documentos.prioridadNC);
      if (documentos.enviarND) prioridadesActivas.push(documentos.prioridadND);
      if (new Set(prioridadesActivas).size !== prioridadesActivas.length) {
        throw new Error("Las prioridades de los tipos activos deben ser distintas.");
      }

      const body = {
        nombre: fd.get("nombre"),
        servidorId,
        database,
        nit: fd.get("nit"),
        activo: fd.get("activo") === "on",
        programacion,
        documentos,
        correo: correoDesdeForm(form),
      };

      if (id) {
        await api("PUT", `/api/tenants/${id}`, body);
        if (logoPendiente) {
          await api("POST", `/api/tenants/${id}/logo`, { dataUrl: logoPendiente });
          logoPendiente = null;
        }
      } else {
        const creado = await api("POST", "/api/tenants", body);
        if (creado.id && logoPendiente) {
          await api("POST", `/api/tenants/${creado.id}/logo`, { dataUrl: logoPendiente });
          logoPendiente = null;
        }
      }

      $("#dialog-tenant").close();
      await refrescarConfig();
      mostrarAviso("Base guardada.");
    } catch (err) {
      mostrarEn("#tenant-error", err.message, "error");
    } finally {
      btn.disabled = false;
    }
  };

  iniciar().catch((e) => {
    $("#cargando").classList.add("oculto");
    alert(e.message);
  });
});
