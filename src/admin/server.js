const path = require("path");
const crypto = require("crypto");
const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");

const store = require("../config/store");
const pool = require("../db/pool");
const { aptitud, listarActividadCola, entorno } = require("../db/cola");
const scheduler = require("../worker/scheduler");
const actividad = require("../lib/actividad");
const logger = require("../lib/logger");
const logo = require("../lib/logo");
const mailClient = require("../mail/client");

function crear() {
  const app = express();

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(express.json({ limit: "1mb" }));
  app.use(
    session({
      secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex"),
      resave: false,
      saveUninitialized: false,
      cookie: { httpOnly: true, sameSite: "lax" },
    })
  );

  const frenoLogin = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    message: { ok: false, error: "Demasiados intentos. Espere 15 minutos." },
  });

  const exige = (req, res, next) => {
    if (req.session?.usuario) return next();
    return res.status(401).json({ ok: false, codigo: "SESION_EXPIRADA", error: "Sesión expirada." });
  };

  const responder = (res, fn) =>
    Promise.resolve()
      .then(fn)
      .then((data) => res.json({ ok: true, ...data }))
      .catch((e) => {
        logger.error(`Panel: ${e.message}`);
        res.status(400).json({ ok: false, error: e.message });
      });

  app.get("/api/estado-inicial", (req, res) => {
    const cfg = store.leer();
    res.json({ ok: true, configurado: !!cfg.admin, autenticado: !!req.session?.usuario, usuario: req.session?.usuario || null });
  });

  app.post("/api/instalar", frenoLogin, (req, res) =>
    responder(res, async () => {
      const cfg = store.leer();
      if (cfg.admin) throw new Error("El panel ya fue instalado.");
      const { usuario, clave } = req.body || {};
      validarClave(clave);
      if (!usuario || usuario.trim().length < 3) throw new Error("Usuario mínimo 3 caracteres.");
      store.guardar({
        ...cfg,
        admin: { usuario: usuario.trim(), hash: bcrypt.hashSync(clave, 12), creado: new Date().toISOString() },
      });
      req.session.usuario = usuario.trim();
      return {};
    })
  );

  app.post("/api/login", frenoLogin, (req, res) =>
    responder(res, async () => {
      const cfg = store.leer();
      const { usuario, clave } = req.body || {};
      if (!cfg.admin || cfg.admin.usuario !== usuario || !bcrypt.compareSync(clave || "", cfg.admin.hash)) {
        throw new Error("Usuario o clave incorrectos.");
      }
      req.session.usuario = cfg.admin.usuario;
      return {};
    })
  );

  app.post("/api/logout", (req, res) => req.session.destroy(() => res.json({ ok: true })));

  app.get("/api/config", exige, (req, res) => res.json({ ok: true, config: store.configPublica() }));

  app.post("/api/servidores", exige, (req, res) =>
    responder(res, async () => {
      const cfg = store.leer();
      const servidor = store.validarServidor({ ...(req.body || {}), id: store.nuevoId() });
      store.assertServidorLibre(cfg.servidores, servidor);
      await pool.probar(servidor);
      store.guardar({ ...cfg, servidores: [...cfg.servidores, servidor] });
      await scheduler.recargar();
      return { id: servidor.id, config: store.configPublica() };
    })
  );

  app.put("/api/servidores/:id", exige, (req, res) =>
    responder(res, async () => {
      const cfg = store.leer();
      const actual = cfg.servidores.find((s) => s.id === req.params.id);
      if (!actual) throw new Error("Servidor SQL no encontrado.");
      const entrada = req.body || {};
      const claveGuardada = store.servidor(actual.id)?.password || "";
      const servidor = store.validarServidor({
        ...actual,
        ...entrada,
        id: actual.id,
        password: store.conservarSiNoCambio(entrada.password, claveGuardada),
      });
      store.assertServidorLibre(cfg.servidores, servidor, actual.id);
      await pool.probar(servidor);
      store.guardar({
        ...cfg,
        servidores: cfg.servidores.map((s) => (s.id === servidor.id ? servidor : s)),
      });
      await scheduler.recargar();
      return { config: store.configPublica() };
    })
  );

  app.delete("/api/servidores/:id", exige, (req, res) =>
    responder(res, async () => {
      const cfg = store.leer();
      const actual = cfg.servidores.find((s) => s.id === req.params.id);
      if (!actual) throw new Error("Servidor SQL no encontrado.");
      const usadas = cfg.tenants.filter((t) => t.servidorId === actual.id);
      if (usadas.length) {
        throw new Error(
          `Este servidor tiene ${usadas.length} base(s): ${usadas.map((t) => t.database).join(", ")}. Elimínelas primero.`
        );
      }
      store.guardar({ ...cfg, servidores: cfg.servidores.filter((s) => s.id !== actual.id) });
      await scheduler.recargar();
      return { config: store.configPublica() };
    })
  );

  app.post("/api/probar-conexion", exige, (req, res) =>
    responder(res, async () => ({ resultado: await pool.probar(conexionPedido(req.body || {})) }))
  );

  app.post("/api/bases", exige, (req, res) =>
    responder(res, async () => ({ bases: await pool.listarBases(conexionPedido(req.body || {})) }))
  );

  app.post("/api/tenants", exige, (req, res) =>
    responder(res, async () => {
      const cfg = store.leer();
      const entrada = req.body || {};
      const servidorId = String(entrada.servidorId || "").trim();
      const database = String(entrada.database || "").trim();
      if (!servidorId) throw new Error("Seleccione el servidor SQL.");
      if (!database) throw new Error("Seleccione una base de datos.");
      if (!cfg.servidores.some((s) => s.id === servidorId)) throw new Error("Servidor SQL no encontrado.");
      store.assertBaseLibre(cfg.tenants, { servidorId, database });
      if (!entrada.correo?.host && String(entrada.correo?.modoEnvio || "").toLowerCase() !== "mailtrap") {
        throw new Error("Configure el servidor SMTP de esta base.");
      }
      const correo = store.mergeCorreo({}, entrada.correo);
      store.validarCorreo(correo);

      const acceso = store.servidor(servidorId);
      await pool.probar({ ...acceso, database });

      const tenant = {
        id: store.nuevoId(),
        servidorId,
        nombre: entrada.nombre || database,
        database,
        nit: String(entrada.nit || "").trim(),
        activo: entrada.activo !== false,
        logo: "",
        correo,
        programacion: { ...store.PROGRAMACION_DEFECTO, ...(entrada.programacion || {}) },
        documentos: store.validarDocumentos(entrada.documentos || {}),
      };
      store.guardar({ ...cfg, tenants: [...cfg.tenants, tenant] });
      await scheduler.recargar();
      return { id: tenant.id, config: store.configPublica() };
    })
  );

  app.put("/api/tenants/:id", exige, (req, res) =>
    responder(res, async () => {
      const cfg = store.leer();
      const actual = cfg.tenants.find((t) => t.id === req.params.id);
      if (!actual) throw new Error("Tenant no encontrado.");
      const entrada = req.body || {};
      if (entrada.database && entrada.database !== actual.database) {
        throw new Error("No se puede cambiar la base de un registro existente. Créela de nuevo en el servidor correcto.");
      }
      if (entrada.servidorId && entrada.servidorId !== actual.servidorId) {
        throw new Error("No se puede mover la base a otro servidor. Créela de nuevo en ese servidor.");
      }

      const tenant = {
        ...actual,
        ...entrada,
        id: actual.id,
        servidorId: actual.servidorId,
        database: actual.database,
        logo: actual.logo || "",
        envioPausado: actual.envioPausado === true,
        motivoPausa: actual.motivoPausa || "",
        correo: store.mergeCorreo(actual.correo, entrada.correo || {}),
        programacion: { ...actual.programacion, ...(entrada.programacion || {}) },
        documentos: store.validarDocumentos({ ...actual.documentos, ...(entrada.documentos || {}) }),
      };
      store.validarCorreo(tenant.correo);
      store.guardar({ ...cfg, tenants: cfg.tenants.map((t) => (t.id === tenant.id ? tenant : t)) });
      await scheduler.recargar();
      return { config: store.configPublica() };
    })
  );

  app.delete("/api/tenants/:id", exige, (req, res) =>
    responder(res, async () => {
      const cfg = store.leer();
      const actual = cfg.tenants.find((t) => t.id === req.params.id);
      if (actual?.logo) logo.eliminarPorTenant(actual.id, actual.logo, actual.servidorId);
      store.guardar({ ...cfg, tenants: cfg.tenants.filter((t) => t.id !== req.params.id) });
      await scheduler.recargar();
      return { config: store.configPublica() };
    })
  );

  app.get("/api/tenants/:id/logo", exige, (req, res) => {
    const tenant = store.tenant(req.params.id);
    if (!tenant?.logo) return res.status(404).end();
    if (!logo.coincide(tenant.logo, tenant.id, tenant.servidorId)) return res.status(404).end();
    const abs = logo.rutaAbsoluta(tenant.logo);
    if (!abs) return res.status(404).end();
    res.type(logo.mimeDesdeRuta(tenant.logo));
    res.sendFile(abs);
  });

  app.post("/api/tenants/:id/logo", exige, express.json({ limit: "4mb" }), (req, res) =>
    responder(res, async () => {
      const cfg = store.leer();
      const actual = cfg.tenants.find((t) => t.id === req.params.id);
      if (!actual) throw new Error("Tenant no encontrado.");

      const dataUrl = req.body?.dataUrl || req.body?.imagen;
      if (!dataUrl) throw new Error("No se recibió la imagen del logo.");

      if (actual.logo) logo.eliminarPorTenant(actual.id, actual.logo, actual.servidorId);
      const ruta = logo.guardarDesdeDataUrl(actual.id, dataUrl, actual.servidorId);

      const tenant = { ...actual, logo: ruta };
      store.guardar({ ...cfg, tenants: cfg.tenants.map((t) => (t.id === tenant.id ? tenant : t)) });
      return { logo: ruta, config: store.configPublica() };
    })
  );

  app.delete("/api/tenants/:id/logo", exige, (req, res) =>
    responder(res, async () => {
      const cfg = store.leer();
      const actual = cfg.tenants.find((t) => t.id === req.params.id);
      if (!actual) throw new Error("Tenant no encontrado.");

      if (actual.logo) logo.eliminarPorTenant(actual.id, actual.logo, actual.servidorId);
      const tenant = { ...actual, logo: "" };
      store.guardar({ ...cfg, tenants: cfg.tenants.map((t) => (t.id === tenant.id ? tenant : t)) });
      return { config: store.configPublica() };
    })
  );

  app.post("/api/tenants/:id/diagnostico", exige, (req, res) =>
    responder(res, async () => {
      const tenant = store.tenant(req.params.id);
      if (!tenant) throw new Error("Tenant no encontrado.");
      const cnx = await pool.obtener(tenant);
      const apt = await aptitud(cnx, true, tenant);
      const nitCoincide = String(apt.NIT || "").trim() === String(tenant.nit || "").trim();
      const cfgCorreo = store.correoEfectivo(tenant);
      return {
        diagnostico: {
          ...apt,
          nitConfigurado: tenant.nit,
          nitCoincide,
          smtpConfigurado: store.correoConfigurado(tenant.correo),
          plantillaHtml: cfgCorreo.plantillaHtml,
          listo: apt.apto && nitCoincide && store.correoConfigurado(tenant.correo),
        },
      };
    })
  );

  app.post("/api/tenants/:id/ciclo", exige, (req, res) =>
    responder(res, async () => ({ resumen: await scheduler.forzarCiclo(req.params.id) }))
  );

  app.post("/api/tenants/entorno", exige, (req, res) =>
    responder(res, async () => {
      const database = String(req.body?.database || "").trim();
      const servidorId = String(req.body?.servidorId || "").trim();
      const tenantId = String(req.body?.tenantId || "").trim();
      const tenantEnv = tenantId ? store.tenant(tenantId) : null;
      const destino = tenantEnv || { servidorId, database };
      if (!destino.database) throw new Error("Indique la base de datos.");
      if (!destino.servidorId) throw new Error("Indique el servidor SQL.");
      const cnx = await pool.obtener(destino);
      return { entorno: await entorno(cnx) };
    })
  );

  app.post("/api/probar-correo", exige, (req, res) =>
    responder(res, async () => {
      const entrada = req.body || {};
      let database = String(entrada.database || "").trim();
      let servidorId = String(entrada.servidorId || "").trim();

      const tenantId = String(entrada.tenantId || entrada.id || "").trim();
      let baseCorreo = {};
      if (tenantId) {
        const actual = store.tenant(tenantId);
        if (!actual) throw new Error("Tenant no encontrado.");
        baseCorreo = actual.correo || {};
        servidorId = actual.servidorId;
        database = actual.database;
      }
      if (!database) throw new Error("Seleccione una base de datos.");
      if (!servidorId) throw new Error("Seleccione el servidor SQL.");

      const correo = store.correoEfectivo({
        correo: store.mergeCorreo(baseCorreo, entrada.correo || {}),
      });
      store.validarCorreo(correo);

      const cnx = await pool.obtener({ servidorId, database });
      const env = await entorno(cnx);
      const destino = correo.destinoPruebas;
      const nombre = entrada.nombre || database;

      await mailClient.enviar({
        cfg: correo,
        destino,
        asunto: "Prueba Qrys.Mail",
        html: `<p>Correo de prueba de <strong>${nombre}</strong> (${database}).</p>
               <p>Entorno: ${env.ES_PRODUCCION ? "PRODUCCIÓN" : "PRUEBAS"} · BDATA_PRODUCCION=${env.BDATA_PRODUCCION || "—"}</p>`,
        text: `Correo de prueba de ${nombre} (${database}).`,
      });

      const aviso = env.ES_PRODUCCION
        ? ""
        : " En bases de pruebas los envíos reales también irán a este correo.";
      return { mensaje: `Correo de prueba enviado a ${destino}.${aviso}` };
    })
  );

  app.post("/api/tenants/:id/probar-correo", exige, (req, res) =>
    responder(res, async () => {
      const actual = store.tenant(req.params.id);
      if (!actual) throw new Error("Tenant no encontrado.");

      const entrada = req.body || {};
      const correo = store.correoEfectivo({
        ...actual,
        correo: store.mergeCorreo(actual.correo, entrada.correo || {}),
      });

      if (!store.correoConfigurado(correo)) throw new Error("Configure SMTP o Mailtrap API de esta base.");
      store.validarCorreo(correo);
      const destino = (entrada.destinoPrueba || correo.destinoPruebas || "").trim();
      if (!destino) throw new Error("Indique el correo de prueba.");

      await mailClient.enviar({
        cfg: correo,
        destino,
        asunto: "Prueba Qrys.Mail",
        html: `<p>Correo de prueba de <strong>${actual.nombre}</strong> (${actual.database}).</p>`,
        text: `Correo de prueba de ${actual.nombre}.`,
      });
      return { mensaje: `Correo de prueba enviado a ${destino}` };
    })
  );

  app.get("/api/estado", exige, (req, res) =>
    responder(res, async () => {
      await scheduler.refrescarEstadoTenants();
      return { estado: scheduler.instantanea() };
    })
  );

  app.post("/api/envio/pausar", exige, (req, res) =>
    responder(res, async () => {
      const motivo = String(req.body?.motivo || "Envío detenido manualmente.").trim();
      scheduler.pausarEnvioGlobal(motivo);
      return { estado: scheduler.instantanea() };
    })
  );

  app.post("/api/envio/reanudar", exige, (req, res) =>
    responder(res, async () => {
      scheduler.reanudarEnvioGlobal();
      return { estado: scheduler.instantanea() };
    })
  );

  app.post("/api/tenants/:id/envio/reanudar", exige, (req, res) =>
    responder(res, async () => {
      scheduler.reanudarEnvioTenant(req.params.id);
      await scheduler.refrescarEstadoTenants();
      return { estado: scheduler.instantanea() };
    })
  );

  app.get("/api/actividad", exige, (req, res) =>
    responder(res, async () => {
      await scheduler.refrescarEstadoTenants();
      const tenants = store.tenantsActivos();
      const cola = {};
      for (const t of tenants) {
        try {
          const cnx = await pool.obtener(t);
          const srv = store.servidorDe(t);
          cola[t.id] = {
            nombre: t.nombre,
            database: t.database,
            servidorId: t.servidorId,
            servidor: srv?.nombre || null,
            ...(await listarActividadCola(cnx)),
          };
        } catch (e) {
          const srv = store.servidorDe(t);
          cola[t.id] = {
            nombre: t.nombre,
            database: t.database,
            servidorId: t.servidorId,
            servidor: srv?.nombre || null,
            activos: [],
            recientes: [],
            error: e.message,
          };
        }
      }
      return { actividad: { ts: new Date().toISOString(), worker: scheduler.instantanea(), ...actividad.instantanea(), cola } };
    })
  );

  app.get("/salud", (req, res) => res.json({ ok: true, servicio: "qrys-mail", ts: new Date().toISOString() }));

  app.use(express.static(path.join(__dirname, "public")));
  return app;
}

function conexionPedido(entrada = {}) {
  const servidorId = String(entrada.servidorId || "").trim();
  const guardado = servidorId ? store.servidor(servidorId) : null;
  if (servidorId && !guardado) throw new Error("Servidor SQL no encontrado.");

  const password =
    entrada.password && entrada.password !== "__GUARDADA__" ? entrada.password : guardado?.password;
  const server = String(entrada.server || guardado?.server || "").trim();
  const user = String(entrada.user || guardado?.user || "").trim();
  if (!server) throw new Error("Indique el servidor SQL.");
  if (!user) throw new Error("El usuario SQL es obligatorio.");
  if (!password) throw new Error("La clave SQL es obligatoria.");

  return {
    server,
    port: Number(entrada.port || guardado?.port) || 1433,
    user,
    password,
    encrypt: entrada.encrypt !== undefined ? !!entrada.encrypt : !!guardado?.encrypt,
    trustServerCertificate:
      entrada.trustServerCertificate !== undefined
        ? entrada.trustServerCertificate !== false
        : guardado?.trustServerCertificate !== false,
    database: entrada.database || "master",
  };
}

function validarClave(clave) {
  const c = String(clave || "");
  if (c.length < 12) throw new Error("La clave debe tener al menos 12 caracteres.");
  const familias = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter((re) => re.test(c)).length;
  if (familias < 3) throw new Error("La clave debe combinar mayúsculas, minúsculas, números o símbolos.");
}

module.exports = { crear };
