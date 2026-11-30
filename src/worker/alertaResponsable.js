const store = require("../config/store");
const mailClient = require("../mail/client");
const logger = require("../lib/logger");

async function enviarAlertaLoteRechazado(tenant, { documentos, detalles }) {
  const cfg = store.correoEfectivo(tenant);
  const destino = cfg.correoResponsable;
  if (!destino) {
    logger.warn(`Sin correo responsable en ${tenant.database}; no se envía alerta de lote rechazado.`);
    return false;
  }

  const filas = documentos.map((doc, i) => {
    const tipo = doc.TIPODOC || "FV";
    const cns = doc.CNSDOC || "—";
    const msg = detalles[i] || "Rechazado";
    return `${tipo} ${cns}: ${msg}`;
  });

  const nombre = tenant.nombre || tenant.database;
  const html = `
    <p>El microservicio <strong>Qrys.Mail</strong> detuvo el envío para <strong>${nombre}</strong>
       (${tenant.database}) porque <strong>todos los correos del último lote fueron rechazados</strong>.</p>
    <p>Revise la configuración SMTP, destinatarios o datos de los documentos antes de reanudar.</p>
    <ul>${filas.map((f) => `<li>${f.replace(/</g, "&lt;")}</li>`).join("")}</ul>
  `;

  await mailClient.enviar({
    cfg,
    destino,
    asunto: `[Qrys.Mail] Envío detenido — ${nombre}`,
    html,
    text: `Envío detenido para ${nombre}. Lote rechazado:\n${filas.join("\n")}`,
  });

  return true;
}

module.exports = { enviarAlertaLoteRechazado };
