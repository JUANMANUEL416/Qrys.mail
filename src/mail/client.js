const nodemailer = require("nodemailer");
const { clasificarExcepcion } = require("./errores");
const { enviarMailtrap } = require("./mailtrap");

function esMailtrap(cfg) {
  return String(cfg?.modoEnvio || "").toLowerCase() === "mailtrap";
}

function esMailtrapLive(cfg) {
  return String(cfg?.host || "").toLowerCase().includes("live.smtp.mailtrap.io");
}

function credencialesSmtp(cfg) {
  const pass = String(cfg.password || "").trim();

  if (esMailtrapLive(cfg)) {
    // Mailtrap producción exige usuario literal «api»; el remitente va en «from».
    return { user: "api", pass };
  }

  return {
    user: String(cfg.user || "").trim(),
    pass,
  };
}

function validarCredencialesSmtp(cfg) {
  if (esMailtrap(cfg)) {
    if (!String(cfg.mailtrapToken || "").trim()) {
      throw new Error("Falta el API Token de Mailtrap.");
    }
    if (!String(cfg.mailtrapSandboxId || "").trim()) {
      throw new Error("Falta el Sandbox ID de Mailtrap.");
    }
    return;
  }

  const user = String(cfg.user || "").trim();
  const pass = String(cfg.password || "").trim();

  if (esMailtrapLive(cfg)) {
    if (!pass) {
      throw new Error(
        "Falta el API Token de Mailtrap en el campo «Clave». En producción use usuario «api» y el token como clave (no la clave del login web)."
      );
    }
    return;
  }

  if (user && !pass) {
    throw new Error(
      "Falta la clave SMTP. Complete el campo «Clave» en Correo SMTP. Si está editando una base ya guardada, vuelva a escribir la clave solo para esta prueba."
    );
  }
}

/**
 * Envía un correo (SMTP o Mailtrap API según configuración del tenant).
 */
async function enviar({ cfg, destino, asunto, html, text, adjuntos = [] }) {
  if (!destino) throw new Error("No hay destinatario.");

  validarCredencialesSmtp(cfg);

  if (esMailtrap(cfg)) {
    return enviarMailtrap({ cfg, destino, asunto, html, text, adjuntos });
  }

  if (!cfg.host) throw new Error("No hay servidor SMTP configurado.");

  const { user, pass } = credencialesSmtp(cfg);
  const puerto = Number(cfg.port) || 587;
  const mailtrapLive = esMailtrapLive(cfg);

  const limiteMs = plazoSmtp(cfg);
  const transport = nodemailer.createTransport({
    host: cfg.host,
    port: puerto,
    secure: !!cfg.secure,
    requireTLS: mailtrapLive || puerto === 587,
    auth: { user, pass },
    connectionTimeout: limiteMs,
    greetingTimeout: limiteMs,
    socketTimeout: limiteMs,
  });

  const fromAddr = cfg.from || (mailtrapLive ? user : cfg.user);
  if (!fromAddr) {
    throw new Error("Indique el remitente (from) o el usuario SMTP.");
  }

  const from = cfg.fromName ? `"${cfg.fromName}" <${fromAddr}>` : fromAddr;

  try {
    const info = await conPlazo(
      transport.sendMail({
        from,
        to: destino,
        subject: asunto,
        html,
        text: text || undefined,
        attachments: adjuntos,
      }),
      limiteMs,
      () => {
        try {
          transport.close();
        } catch {
          /* el plazo ya venció */
        }
      }
    );
    return info;
  } catch (e) {
    const clasificacion = clasificarExcepcion(e);
    const err = new Error(clasificacion.mensaje);
    err.clasificacion = clasificacion;
    throw err;
  } finally {
    await cerrarTransporte(transport);
  }
}

/** Un envío no puede retener el lote más de este tiempo. */
function plazoSmtp(cfg) {
  const pedido = Number(cfg?.timeoutMs) || 20000;
  return Math.min(20000, Math.max(8000, pedido));
}

function conPlazo(promesa, ms, alVencer) {
  let timer;
  const plazo = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try {
        alVencer();
      } catch {
        /* cerrar el transporte no debe ocultar el plazo */
      }
      const e = new Error("No se pudo conectar al servidor SMTP. Revise host, puerto, firewall y que el servidor esté disponible.");
      e.code = "ETIMEDOUT";
      reject(e);
    }, ms);
  });
  return Promise.race([promesa, plazo]).finally(() => clearTimeout(timer));
}

function cerrarTransporte(transport, ms = 2500) {
  return new Promise((resolve) => {
    if (typeof transport?.close !== "function") return resolve();

    let listo = false;
    const terminar = () => {
      if (listo) return;
      listo = true;
      resolve();
    };

    const timer = setTimeout(terminar, ms);

    try {
      transport.close(() => {
        clearTimeout(timer);
        terminar();
      });
    } catch {
      clearTimeout(timer);
      terminar();
    }
  });
}

module.exports = { enviar, validarCredencialesSmtp, esMailtrap };
