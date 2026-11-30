const sql = require("mssql");
const store = require("../config/store");
const logger = require("../lib/logger");

const pools = new Map();

function destinoDe(entrada) {
  if (typeof entrada === "string") {
    const cfg = store.config();
    const servidores = cfg.servidores.filter((s) => s.server);
    if (servidores.length === 1) return { servidor: servidores[0], database: entrada };

    const coinciden = cfg.tenants.filter((t) => t.database === entrada);
    if (coinciden.length === 1) {
      const servidor = store.servidor(coinciden[0].servidorId);
      if (servidor?.server) return { servidor, database: entrada };
    }

    throw new Error(`Hay varios servidores SQL. No se puede abrir "${entrada}" sin indicar el servidor.`);
  }

  const database = String(entrada?.database || "").trim();
  const servidor = store.servidor(entrada?.servidorId);
  if (!servidor?.server) throw new Error("La base no tiene un servidor SQL válido.");
  if (!database) throw new Error("Falta el nombre de la base de datos.");
  return { servidor, database };
}

function configuracion(servidor, database) {
  return {
    server: servidor.server,
    port: Number(servidor.port) || 1433,
    user: servidor.user,
    password: servidor.password,
    database,
    connectionTimeout: Number(servidor.connectionTimeoutMs) || 30000,
    requestTimeout: Number(servidor.requestTimeoutMs) || 5 * 60 * 1000,
    options: {
      encrypt: !!servidor.encrypt,
      trustServerCertificate: servidor.trustServerCertificate !== false,
      useUTC: false,
    },
    pool: { max: 4, min: 0, idleTimeoutMillis: 60000 },
  };
}

function firma(servidor, database) {
  return [servidor.id, servidor.server, servidor.port, servidor.user, servidor.password, database].join("|");
}

function clave(servidor, database) {
  return `${servidor.id}|${database}`;
}

async function obtener(entrada) {
  const { servidor, database } = destinoDe(entrada);
  const id = clave(servidor, database);
  const marca = firma(servidor, database);
  const existente = pools.get(id);

  if (existente) {
    if (existente.firma === marca && existente.pool.connected) return existente.pool;
    pools.delete(id);
    await existente.pool.close().catch(() => {});
  }

  const pool = new sql.ConnectionPool(configuracion(servidor, database));
  pool.on("error", (err) => {
    logger.error(`Error en el pool ${servidor.nombre || servidor.server}/${database}: ${err.message}`);
    const actual = pools.get(id);
    if (actual?.pool === pool) pools.delete(id);
  });

  await pool.connect();
  pools.set(id, { pool, firma: marca });
  return pool;
}

async function probar({ server, port, user, password, database, encrypt, trustServerCertificate }) {
  const pool = new sql.ConnectionPool({
    server,
    port: Number(port) || 1433,
    user,
    password,
    database: database || "master",
    connectionTimeout: 15000,
    requestTimeout: 15000,
    options: {
      encrypt: !!encrypt,
      trustServerCertificate: trustServerCertificate !== false,
    },
  });

  try {
    await pool.connect();
    const r = await pool.request().query("SELECT VERSION = @@VERSION, BASE = DB_NAME()");
    return { ok: true, ...r.recordset[0] };
  } finally {
    await pool.close().catch(() => {});
  }
}

async function listarBases(conexion) {
  const pool = new sql.ConnectionPool({
    server: conexion.server,
    port: Number(conexion.port) || 1433,
    user: conexion.user,
    password: conexion.password,
    database: "master",
    connectionTimeout: 15000,
    requestTimeout: 30000,
    options: {
      encrypt: !!conexion.encrypt,
      trustServerCertificate: conexion.trustServerCertificate !== false,
    },
  });

  try {
    await pool.connect();
    const r = await pool.request().query(`
      SELECT NOMBRE = name FROM sys.databases
       WHERE database_id > 4 AND state = 0 ORDER BY name
    `);
    return r.recordset.map((x) => x.NOMBRE);
  } finally {
    await pool.close().catch(() => {});
  }
}

async function cerrarTodo() {
  for (const [, item] of pools) {
    await item.pool.close().catch(() => {});
  }
  pools.clear();
}

module.exports = { obtener, probar, listarBases, cerrarTodo, sql };
