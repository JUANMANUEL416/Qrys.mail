const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { cifrar, descifrar } = require("./crypto");

const RAIZ = path.resolve(__dirname, "..", "..");
const RUTA = path.join(RAIZ, "data", "config.json");

const PROGRAMACION_DEFECTO = {
  intervaloMin: 5,
  intervaloPrioridadSeg: 60,
  horaInicio: "00:00",
  horaFin: "23:59",
  dias: [0, 1, 2, 3, 4, 5, 6],
  lote: 20,
  maxIntentos: 5,
  minHorasDesdeFactura: 0,
  watchdogMin: 90,
  concurrencia: 1,
  /** Reintentos automáticos de rechazados por tercero (tras agotar pendientes frescos). */
  reintentosActivos: true,
  loteReintento: 5,
  pausaReintentoSeg: 60,
  pausaEntreEnviosReintentoMs: 4000,
  cadaVerificarNuevos: 10,
  /** Pausa mínima entre lotes cuando el ciclo anterior fue 100 % exitoso. */
  pausaEntreLotesExitoMs: 1000,
};

const CORREO_DEFECTO = {
  /** smtp | mailtrap */
  modoEnvio: "smtp",
  host: "",
  port: 587,
  secure: false,
  user: "",
  password: "",
  mailtrapToken: "",
  mailtrapSandboxId: "",
  from: "",
  fromName: "",
  timeoutMs: 60000,
  plantillaHtml: "templates/correo.html",
  adjuntarXml: true,
  /* Override obligatorio: en base de pruebas redirige TODO el correo aqui. */
  destinoPruebas: "",
  /* Alertas cuando un lote completo es rechazado o se detiene el envío. */
  correoResponsable: "",
};

/** Tipos de documento a enviar por correo (por tenant). */
const DOCUMENTOS_DEFECTO = {
  enviarFV: true,
  enviarNC: true,
  enviarND: true,
  /** Menor número = se procesa antes (tras prioridad manual de cola). */
  prioridadFV: 1,
  prioridadNC: 2,
  prioridadND: 3,
  /** Solo NC cuya factura referenciada (FTR.F_FACTURA) sea >= esta fecha (YYYY-MM-DD). Vacío = sin límite. */
  ncFacturaDesde: "",
};

function prioridadDocumento(valor, defecto) {
  const n = Number(valor);
  if (!Number.isFinite(n) || n < 1) return defecto;
  return Math.min(99, Math.floor(n));
}

function normalizarDocumentos(documentos = {}) {
  const d = { ...DOCUMENTOS_DEFECTO, ...documentos };
  const fecha = String(d.ncFacturaDesde || "").trim();
  return {
    enviarFV: d.enviarFV !== false,
    enviarNC: d.enviarNC !== false,
    enviarND: d.enviarND !== false,
    prioridadFV: prioridadDocumento(d.prioridadFV, 1),
    prioridadNC: prioridadDocumento(d.prioridadNC, 2),
    prioridadND: prioridadDocumento(d.prioridadND, 3),
    ncFacturaDesde: /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? fecha : "",
  };
}

function validarDocumentos(documentos) {
  const d = normalizarDocumentos(documentos);
  if (!d.enviarFV && !d.enviarNC && !d.enviarND) {
    throw new Error("Seleccione al menos un tipo de documento a enviar (FV, NC o ND).");
  }

  const activos = [];
  if (d.enviarFV) activos.push({ tipo: "FV", p: d.prioridadFV });
  if (d.enviarNC) activos.push({ tipo: "NC", p: d.prioridadNC });
  if (d.enviarND) activos.push({ tipo: "ND", p: d.prioridadND });

  const vistos = new Set();
  for (const { tipo, p } of activos) {
    if (vistos.has(p)) {
      throw new Error(`Las prioridades de los tipos activos deben ser distintas (conflicto en ${tipo} = ${p}).`);
    }
    vistos.add(p);
  }

  return d;
}

function validarCorreo(correo) {
  const destino = String(correo?.destinoPruebas || "").trim();
  if (!destino) throw new Error("El correo de pruebas es obligatorio.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destino)) {
    throw new Error("El correo de pruebas no tiene un formato válido.");
  }
  const responsable = String(correo?.correoResponsable || "").trim();
  if (responsable && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(responsable)) {
    throw new Error("El correo del responsable no tiene un formato válido.");
  }

  const modo = String(correo?.modoEnvio || "smtp").toLowerCase();
  if (modo === "mailtrap") {
    if (!String(correo?.mailtrapToken || "").trim()) throw new Error("El API Token de Mailtrap es obligatorio.");
    if (!String(correo?.mailtrapSandboxId || "").trim()) throw new Error("El Sandbox ID de Mailtrap es obligatorio.");
    return;
  }

  if (!String(correo?.host || "").trim()) throw new Error("El host SMTP es obligatorio.");
}

const SERVIDOR_DEFECTO = {
  id: "",
  nombre: "",
  server: "",
  port: 1433,
  user: "",
  password: "",
  connectionTimeoutMs: 30000,
  requestTimeoutMs: 5 * 60 * 1000,
  encrypt: false,
  trustServerCertificate: true,
};

const CONFIG_DEFECTO = {
  version: 2,
  admin: null,
  servidores: [],
  tenants: [],
};

let cache = null;

function estructurarTenant(t, correoLegacy = null) {
  const correo = { ...CORREO_DEFECTO, ...(t.correo || {}) };
  /* Migración suave: config antigua con correo global → tenants sin SMTP propio. */
  if (!correo.host && correoLegacy?.host) {
    Object.assign(correo, {
      host: correoLegacy.host,
      port: correoLegacy.port ?? correo.port,
      secure: correoLegacy.secure ?? correo.secure,
      user: correoLegacy.user || correo.user,
      password: correoLegacy.password || correo.password,
      from: correoLegacy.from || correo.from,
      fromName: correoLegacy.fromName || correo.fromName,
      timeoutMs: correoLegacy.timeoutMs ?? correo.timeoutMs,
      plantillaHtml: correoLegacy.plantillaHtml || correo.plantillaHtml,
      adjuntarXml: correoLegacy.adjuntarXml ?? correo.adjuntarXml,
      destinoPruebas: correoLegacy.destinoPruebas || correo.destinoPruebas,
    });
  }

  return {
    ...t,
    servidorId: String(t.servidorId || "").trim(),
    logo: String(t.logo || "").trim(),
    envioPausado: t.envioPausado === true,
    motivoPausa: String(t.motivoPausa || "").trim(),
    correo,
    programacion: { ...PROGRAMACION_DEFECTO, ...(t.programacion || {}) },
    documentos: normalizarDocumentos(t.documentos),
  };
}

function idEstableServidor(sql) {
  const base = `${String(sql.server || "").trim().toLowerCase()}|${Number(sql.port) || 1433}|${String(sql.user || "").trim().toLowerCase()}`;
  return `srv-${crypto.createHash("sha1").update(base).digest("hex").slice(0, 16)}`;
}

function normalizarServidor(s = {}, indice = 0) {
  const port = Number(s.port) || 1433;
  return {
    ...SERVIDOR_DEFECTO,
    id: String(s.id || "").trim(),
    nombre: String(s.nombre || s.server || `Servidor ${indice + 1}`).trim(),
    server: String(s.server || "").trim(),
    port,
    user: String(s.user || "").trim(),
    password: s.password || "",
    connectionTimeoutMs: Number(s.connectionTimeoutMs) || SERVIDOR_DEFECTO.connectionTimeoutMs,
    requestTimeoutMs: Number(s.requestTimeoutMs) || SERVIDOR_DEFECTO.requestTimeoutMs,
    encrypt: !!s.encrypt,
    trustServerCertificate: s.trustServerCertificate !== false,
  };
}

function validarServidor(servidor) {
  const s = normalizarServidor(servidor);
  if (!s.nombre) throw new Error("Indique un nombre para el servidor.");
  if (!s.server) throw new Error("El servidor SQL es obligatorio.");
  if (!s.user) throw new Error("El usuario SQL es obligatorio.");
  if (!s.password) throw new Error("La clave SQL es obligatoria.");
  if (s.port < 1 || s.port > 65535) throw new Error("Puerto SQL no válido.");
  return s;
}

function mismoAcceso(a, b) {
  return (
    String(a.server || "").trim().toLowerCase() === String(b.server || "").trim().toLowerCase() &&
    (Number(a.port) || 1433) === (Number(b.port) || 1433) &&
    String(a.user || "").trim().toLowerCase() === String(b.user || "").trim().toLowerCase()
  );
}

function leer() {
  if (cache) return cache;

  if (!fs.existsSync(RUTA)) {
    cache = estructurar(CONFIG_DEFECTO);
    return cache;
  }

  cache = estructurar(JSON.parse(fs.readFileSync(RUTA, "utf8")));
  return cache;
}

function estructurar(cfg) {
  const legacyCorreo = cfg.correo || null;
  const sinLista = !Array.isArray(cfg.servidores) || cfg.servidores.length === 0;
  let servidores = Array.isArray(cfg.servidores) ? cfg.servidores.map((s, i) => normalizarServidor(s, i)) : [];

  if (!servidores.length && String(cfg.sql?.server || "").trim()) {
    servidores = [
      normalizarServidor(
        {
          ...cfg.sql,
          id: cfg.sql.id || idEstableServidor(cfg.sql),
          nombre: cfg.sql.nombre || "Servidor principal",
        },
        0
      ),
    ];
  }

  const idLegacy = sinLista ? servidores[0]?.id || "" : "";
  return {
    version: 2,
    admin: cfg.admin ?? null,
    servidores,
    tenants: (cfg.tenants || []).map((t) => {
      const tenant = estructurarTenant(t, legacyCorreo);
      if (!tenant.servidorId && idLegacy) tenant.servidorId = idLegacy;
      return tenant;
    }),
  };
}

function cifrarCorreo(correo) {
  return {
    ...correo,
    password: cifrar(correo?.password),
    mailtrapToken: cifrar(correo?.mailtrapToken),
  };
}

function descifrarCorreo(correo) {
  return {
    ...correo,
    password: descifrar(correo?.password),
    mailtrapToken: descifrar(correo?.mailtrapToken),
  };
}

function guardar(cfg) {
  const destino = estructurar(cfg);

  destino.servidores = destino.servidores.map((s) => ({
    ...s,
    password: cifrar(s.password),
  }));
  destino.tenants = destino.tenants.map((t) => ({
    ...t,
    correo: cifrarCorreo(t.correo),
  }));
  delete destino.sql;
  delete destino.correo;

  fs.mkdirSync(path.dirname(RUTA), { recursive: true });
  const tmp = `${RUTA}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(destino, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, RUTA);

  cache = destino;
  return cache;
}

function config() {
  const cfg = leer();
  return {
    ...cfg,
    servidores: cfg.servidores.map((s) => ({ ...s, password: descifrar(s.password) })),
    tenants: cfg.tenants.map((t) => ({
      ...t,
      correo: descifrarCorreo(t.correo),
    })),
  };
}

function servidorPublico(s) {
  return { ...s, password: s.password ? "__GUARDADA__" : "" };
}

function configPublica() {
  const cfg = leer();
  return {
    version: cfg.version,
    configurado: !!cfg.admin,
    servidores: cfg.servidores.map(servidorPublico),
    tenants: cfg.tenants.map((t) => ({
      ...t,
      correo: {
        ...t.correo,
        password: t.correo?.password ? "__GUARDADA__" : "",
        mailtrapToken: t.correo?.mailtrapToken ? "__GUARDADA__" : "",
      },
    })),
  };
}

function servidor(id) {
  if (!id) return null;
  return config().servidores.find((s) => s.id === id) || null;
}

function servidores() {
  return config().servidores;
}

function servidorDe(tenant) {
  return servidor(tenant?.servidorId);
}

function assertServidorLibre(lista, candidato, exceptoId = "") {
  if (lista.some((s) => s.id !== exceptoId && s.id === candidato.id)) {
    throw new Error("Ya existe un servidor con ese identificador.");
  }
  if (lista.some((s) => s.id !== exceptoId && mismoAcceso(s, candidato))) {
    throw new Error("Ya existe un servidor con ese host, puerto y usuario.");
  }
}

function assertBaseLibre(lista, { servidorId, database, exceptoId = "" }) {
  const db = String(database || "").trim();
  const ocupada = lista.some(
    (t) => t.id !== exceptoId && t.servidorId === servidorId && String(t.database).trim() === db
  );
  if (ocupada) {
    throw new Error(`La base ${db} ya está atendida en este servidor.`);
  }
}

function tenant(id) {
  return config().tenants.find((t) => t.id === id) || null;
}

function tenantsActivos() {
  return config().tenants.filter((t) => t.activo !== false);
}

function conservarSiNoCambio(nuevo, actual) {
  return nuevo === "__GUARDADA__" || nuevo === undefined ? actual : nuevo;
}

function nuevoId() {
  return crypto.randomUUID();
}

function invalidarCache() {
  cache = null;
}

/** SMTP de la base: cada tenant tiene su propia configuración. */
function correoEfectivo(tenant) {
  const c = { ...CORREO_DEFECTO, ...(tenant?.correo || {}) };
  const modo = String(c.modoEnvio || "smtp").toLowerCase() === "mailtrap" ? "mailtrap" : "smtp";
  return {
    modoEnvio: modo,
    host: c.host || "",
    port: Number(c.port) || 587,
    secure: !!c.secure,
    user: c.user || "",
    password: c.password || "",
    mailtrapToken: c.mailtrapToken || "",
    mailtrapSandboxId: String(c.mailtrapSandboxId || "").trim(),
    from: c.from || "",
    fromName: c.fromName || "",
    timeoutMs: Number(c.timeoutMs) || 60000,
    plantillaHtml: c.plantillaHtml || CORREO_DEFECTO.plantillaHtml,
    adjuntarXml: c.adjuntarXml !== false,
    destinoPruebas: (c.destinoPruebas || "").trim(),
    correoResponsable: (c.correoResponsable || "").trim(),
  };
}

function correoConfigurado(correo) {
  const cfg = correoEfectivo({ correo });
  if (cfg.modoEnvio === "mailtrap") {
    return !!(cfg.mailtrapToken && cfg.mailtrapSandboxId);
  }
  return !!cfg.host;
}

function mergeCorreo(actual, entrada) {
  const merged = {
    ...CORREO_DEFECTO,
    ...actual,
    ...entrada,
    password: conservarSiNoCambio(entrada?.password, actual?.password),
    mailtrapToken: conservarSiNoCambio(entrada?.mailtrapToken, actual?.mailtrapToken),
  };

  const modo = String(merged.modoEnvio || "smtp").toLowerCase();
  if (modo === "mailtrap") {
    return merged;
  }

  merged.modoEnvio = "smtp";
  // Migración: si venían de Mailtrap API y no reescribieron clave SMTP, reutilizar el token.
  if (!merged.password && merged.mailtrapToken) {
    merged.password = merged.mailtrapToken;
  }
  return merged;
}

function documentosEfectivos(tenant) {
  return normalizarDocumentos(tenant?.documentos);
}

function parametrosDocumentosSql(tenant) {
  const d = documentosEfectivos(tenant);
  return {
    ENVIAR_FV: d.enviarFV ? 1 : 0,
    ENVIAR_NC: d.enviarNC ? 1 : 0,
    ENVIAR_ND: d.enviarND ? 1 : 0,
    NC_FACTURA_DESDE: d.ncFacturaDesde || null,
    PRIORIDAD_FV: d.prioridadFV,
    PRIORIDAD_NC: d.prioridadNC,
    PRIORIDAD_ND: d.prioridadND,
  };
}

function parametrosAptitudSql(tenant) {
  const p = tenant?.programacion || {};
  return {
    ...parametrosDocumentosSql(tenant),
    WATCHDOG_MIN: Number(p.watchdogMin) || 90,
    MAX_INTENTOS: Number(p.maxIntentos) || 5,
  };
}

function pausarEnvioTenant(id, motivo = "") {
  const cfg = leer();
  const tenant = cfg.tenants.find((t) => t.id === id);
  if (!tenant) throw new Error("Tenant no encontrado.");
  tenant.envioPausado = true;
  tenant.motivoPausa = String(motivo || "Envío detenido manualmente.").slice(0, 500);
  guardar(cfg);
  return tenant;
}

function reanudarEnvioTenant(id) {
  const cfg = leer();
  const tenant = cfg.tenants.find((t) => t.id === id);
  if (!tenant) throw new Error("Tenant no encontrado.");
  tenant.envioPausado = false;
  tenant.motivoPausa = "";
  guardar(cfg);
  return tenant;
}

module.exports = {
  RUTA,
  PROGRAMACION_DEFECTO,
  CORREO_DEFECTO,
  DOCUMENTOS_DEFECTO,
  SERVIDOR_DEFECTO,
  leer,
  guardar,
  config,
  configPublica,
  tenant,
  tenantsActivos,
  conservarSiNoCambio,
  nuevoId,
  invalidarCache,
  correoEfectivo,
  correoConfigurado,
  mergeCorreo,
  validarCorreo,
  validarDocumentos,
  normalizarDocumentos,
  documentosEfectivos,
  parametrosDocumentosSql,
  parametrosAptitudSql,
  pausarEnvioTenant,
  reanudarEnvioTenant,
  validarServidor,
  normalizarServidor,
  servidor,
  servidores,
  servidorDe,
  assertServidorLibre,
  assertBaseLibre,
};
