require("dotenv").config();

const logger = require("./lib/logger");
const store = require("./config/store");
const admin = require("./admin/server");
const scheduler = require("./worker/scheduler");

const PUERTO = Number(process.env.ADMIN_PORT) || 4601;
const HOST = process.env.ADMIN_HOST || "127.0.0.1";

function arrancar() {
  const cfg = store.leer();
  const servidor = admin.crear().listen(PUERTO, HOST, () => {
    logger.info(`Panel de administracion en http://${HOST}:${PUERTO}`);

    if (!cfg.admin) {
      logger.warn("Primer arranque: entre al panel para crear el usuario administrador.");
      return;
    }

    scheduler.iniciar();
  });

  servidor.on("error", (e) => {
    logger.error(
      e.code === "EADDRINUSE"
        ? `El puerto ${PUERTO} ya esta en uso. Cambie ADMIN_PORT.`
        : `No se pudo abrir el panel: ${e.message}`
    );
    process.exit(1);
  });

  const cerrar = async (senal) => {
    logger.info(`${senal} recibido. Cerrando...`);
    servidor.close();
    try {
      await scheduler.detener();
    } catch (e) {
      logger.error(`Error al detener worker: ${e.message}`);
    }
    process.exit(0);
  };

  process.on("SIGINT", () => cerrar("SIGINT"));
  process.on("SIGTERM", () => cerrar("SIGTERM"));
  process.on("unhandledRejection", (razon) => {
    logger.error(`Promesa sin capturar: ${razon?.message || razon}`, { stack: razon?.stack });
  });
}

arrancar();
