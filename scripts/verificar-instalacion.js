require("dotenv").config();

const fs = require("fs");
const path = require("path");
const store = require("../src/config/store");
const pool = require("../src/db/pool");
const { aptitud } = require("../src/db/cola");

const RAIZ = path.resolve(__dirname, "..");

const MOTIVOS = {
  MODO_INACTIVO: "FTR_MAIL_MODO no está en 'MICROSERVICIO'",
  SIN_COLA: "Falta tabla/procedimiento FTR_MAIL_COLA",
  SIN_NIT: "Falta NIT del emisor (IDTERCEROINSTALADO)",
  NIT_NO_COINCIDE: "NIT del panel no coincide con el de la base",
  SIN_SMTP: "SMTP incompleto en el tenant",
};

function ok(msg) {
  console.log(`  OK  ${msg}`);
}

function warn(msg) {
  console.log(`  AVISO  ${msg}`);
}

function fail(msg) {
  console.log(`  ERROR  ${msg}`);
}

async function main() {
  let errores = 0;

  console.log("=== Qrys.Mail — verificación de instalación ===\n");

  const nodeMajor = Number(process.versions.node.split(".")[0]);
  if (nodeMajor >= 20) ok(`Node.js ${process.version}`);
  else {
    fail(`Node.js ${process.version} — se requiere >= 20`);
    errores++;
  }

  if (fs.existsSync(path.join(RAIZ, "node_modules"))) ok("Dependencias (node_modules)");
  else {
    fail("Faltan dependencias — ejecute: npm install --omit=dev");
    errores++;
  }

  if (fs.existsSync(path.join(RAIZ, ".env"))) ok("Archivo .env");
  else {
    fail("Falta .env — ejecute instalar.bat");
    errores++;
  }

  const tieneLlave =
    (process.env.QRYS_MAIL_KEY || "").trim() || fs.existsSync(path.join(RAIZ, "data", "master.key"));
  if (tieneLlave) ok("Llave de cifrado (QRYS_MAIL_KEY o data/master.key)");
  else {
    fail("Sin llave de cifrado — ejecute: node scripts/preparar-env.js");
    errores++;
  }

  let cfg;
  try {
    cfg = store.config();
    ok("data/config.json legible");
  } catch (e) {
    fail(`config.json: ${e.message}`);
    process.exit(1);
  }

  if (cfg.admin) ok(`Usuario admin: ${cfg.admin.usuario}`);
  else warn("Sin usuario admin — entre al panel en el primer arranque para crearlo");

  const servidores = (cfg.servidores || []).filter((s) => String(s.server || "").trim());
  if (servidores.length) {
    for (const s of servidores) ok(`SQL ${s.nombre || s.server}: ${s.server}:${s.port || 1433}`);
  } else warn("SQL sin configurar — agregue un servidor en el panel");

  const activos = (cfg.tenants || []).filter((t) => t.activo !== false);
  console.log(`\nTenants activos: ${activos.length}`);

  if (!activos.length) {
    warn("No hay bases configuradas — agregue tenants en el panel");
  }

  const pendientes = [];

  for (const t of activos) {
    const srv = cfg.servidores.find((s) => s.id === t.servidorId);
    console.log(`\n--- ${t.nombre} · ${srv?.nombre || "sin servidor"} / ${t.database} ---`);

    if (!String(t.correo?.host || "").trim()) {
      fail("SMTP sin host");
      pendientes.push({ tenant: t.nombre, motivo: "SMTP incompleto" });
    } else if (!String(t.correo?.destinoPruebas || "").trim()) {
      fail("Falta correo de pruebas");
      pendientes.push({ tenant: t.nombre, motivo: "Correo de pruebas obligatorio" });
    } else {
      ok(`SMTP: ${t.correo.host}`);
    }

    try {
      if (!srv?.server) throw new Error("La base no tiene servidor SQL asignado.");
      await pool.probar({ ...srv, database: t.database, password: srv.password });
      ok("Conexión SQL");

      const cnx = await pool.obtener(t);
      const apt = await aptitud(cnx, true, t);
      const listo = apt.OK === "OK";
      const motivo = apt.MOTIVO;
      const pend = apt.PENDIENTES ?? 0;

      if (listo) ok("Aptitud: listo para enviar");
      else {
        const texto = MOTIVOS[motivo] || motivo || "No listo";
        fail(`Aptitud: ${texto}`);
        pendientes.push({ tenant: t.nombre, motivo: texto });
      }

      console.log(`  Entorno: ${apt.ES_PRODUCCION ? "producción" : "pruebas"}`);
      console.log(`  Pendientes en cola: ${pend}`);
    } catch (e) {
      const msg = String(e.message).split("\n")[0];
      fail(msg);
      pendientes.push({ tenant: t.nombre, motivo: msg });
    }
  }

  console.log("\n=== RESUMEN ===");
  if (errores) {
    console.log(`Instalación incompleta: ${errores} error(es) de entorno.`);
    process.exit(1);
  }

  if (!pendientes.length) {
    console.log("Instalación correcta. Servicio listo para operar.");
    process.exit(0);
  }

  console.log("El servicio puede arrancar, pero revise:");
  [...new Map(pendientes.map((p) => [`${p.tenant}:${p.motivo}`, p])).values()].forEach((p, i) => {
    console.log(`${i + 1}. [${p.tenant}] ${p.motivo}`);
  });
  process.exit(2);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
