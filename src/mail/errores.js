const TECNICO = "TECNICO";
const VALIDACION = "VALIDACION";

/** Catálogo de códigos SMTP frecuentes (respuesta numérica + enhanced status). */
const CATALOGO_SMTP = {
  421: { categoria: "SERVICIO_NO_DISPONIBLE", titulo: "Servicio SMTP no disponible (temporal)", reintentable: true },
  450: { categoria: "BUZON_TEMPORAL", titulo: "Buzón destino temporalmente no disponible", reintentable: true },
  451: { categoria: "ERROR_LOCAL", titulo: "Error local en el servidor de correo (temporal)", reintentable: true },
  452: { categoria: "ESPACIO_INSUFICIENTE", titulo: "Espacio insuficiente en buzón destino (temporal)", reintentable: true },
  454: { categoria: "TLS_REQUERIDO", titulo: "TLS/SSL requerido por el servidor", reintentable: false },
  534: { categoria: "AUTENTICACION", titulo: "Mecanismo de autenticación SMTP no aceptado", reintentable: false },
  535: { categoria: "AUTENTICACION", titulo: "Usuario o clave SMTP rechazados", reintentable: false },
  550: { categoria: "RECHAZO_PERMANENTE", titulo: "Rechazo permanente del destinatario o mensaje", reintentable: false },
  551: { categoria: "USUARIO_NO_LOCAL", titulo: "Usuario no local; reenvío no permitido", reintentable: false },
  552: { categoria: "BUZON_LLENO", titulo: "Buzón destino lleno", reintentable: true },
  553: { categoria: "NOMBRE_BUZON_INVALIDO", titulo: "Nombre de buzón no permitido o relay denegado", reintentable: false },
  554: { categoria: "TRANSACCION_RECHAZADA", titulo: "Transacción rechazada (política antispam o filtro)", reintentable: false },
};

const CATALOGO_ENHANCED = {
  "5.1.1": { categoria: "BUZON_INEXISTENTE", titulo: "Buzón destino inexistente", reintentable: false },
  "5.1.2": { categoria: "DOMINIO_INVALIDO", titulo: "Dominio destino inválido o inexistente", reintentable: false },
  "5.1.8": { categoria: "DOMINIO_REMITENTE", titulo: "Dominio del remitente rechazado", reintentable: false },
  "5.2.1": { categoria: "BUZON_INACTIVO", titulo: "Buzón desactivado o suspendido", reintentable: false },
  "5.2.2": { categoria: "BUZON_LLENO", titulo: "Buzón destino lleno", reintentable: true },
  "5.4.1": { categoria: "LIMITE_VELOCIDAD", titulo: "Límite de velocidad o demasiadas conexiones al destino", reintentable: true },
  "5.4.2": { categoria: "LIMITE_VELOCIDAD", titulo: "Límite de envíos por conexión superado", reintentable: true },
  "5.7.1": { categoria: "POLITICA_ANTISPAM", titulo: "Rechazado por política antispam o relay denegado", reintentable: false },
  "4.2.1": { categoria: "LIMITE_VELOCIDAD", titulo: "Demasiados mensajes desde esta IP (temporal)", reintentable: true },
  "4.3.2": { categoria: "SERVICIO_NO_DISPONIBLE", titulo: "Servidor destino temporalmente saturado", reintentable: true },
  "4.7.1": { categoria: "GREYLIST", titulo: "Greylisting: reintente más tarde", reintentable: true },
};

function textoError(e) {
  return String(e?.response || e?.message || e || "").trim();
}

function extraerCodigoSmtp(e) {
  const n = Number(e?.responseCode);
  if (Number.isFinite(n) && n >= 400 && n < 600) return n;

  const msg = textoError(e);
  const m = msg.match(/\b([45]\d{2})\b/);
  return m ? Number(m[1]) : null;
}

function extraerEnhancedCode(texto) {
  const m = String(texto || "").match(/\b([45]\.\d\.\d+(?:\.\d+)?)\b/);
  return m ? m[1] : null;
}

function entradaCatalogo(codigoSmtp, codigoEnhanced) {
  if (codigoEnhanced && CATALOGO_ENHANCED[codigoEnhanced]) {
    return { ...CATALOGO_ENHANCED[codigoEnhanced], fuente: "enhanced" };
  }
  if (codigoSmtp && CATALOGO_SMTP[codigoSmtp]) {
    return { ...CATALOGO_SMTP[codigoSmtp], fuente: "smtp" };
  }
  return null;
}

function inferirPorTexto(texto) {
  const t = String(texto || "").toLowerCase();
  if (/rate.?limit|too many|throttl|exceeded|try again later|deferred|temporar/i.test(t)) {
    return { categoria: "LIMITE_VELOCIDAD", titulo: "Límite de envíos o throttling del servidor destino", reintentable: true, fuente: "texto" };
  }
  if (/user unknown|mailbox unavailable|does not exist|no such user|recipient address rejected|invalid recipient/i.test(t)) {
    return { categoria: "BUZON_INEXISTENTE", titulo: "Buzón destino inexistente o no válido", reintentable: false, fuente: "texto" };
  }
  if (/mailbox full|over quota|storage/i.test(t)) {
    return { categoria: "BUZON_LLENO", titulo: "Buzón destino lleno", reintentable: true, fuente: "texto" };
  }
  if (/relay|policy|spam|blocked|blacklist/i.test(t)) {
    return { categoria: "POLITICA_ANTISPAM", titulo: "Rechazado por política, relay o filtro antispam", reintentable: false, fuente: "texto" };
  }
  return null;
}

function formatearMensaje({ codigoSmtp, codigoEnhanced, titulo, respuestaOriginal }) {
  const prefijo = [
    codigoSmtp ? `SMTP ${codigoSmtp}` : null,
    codigoEnhanced ? codigoEnhanced : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const detalleResp = respuestaOriginal ? ` — ${respuestaOriginal.slice(0, 200)}` : "";
  return prefijo ? `[${prefijo}] ${titulo}${detalleResp}` : titulo;
}

function clasificarExcepcion(e) {
  const respuestaOriginal = textoError(e);
  const codigoSmtp = extraerCodigoSmtp(e);
  const codigoEnhanced = extraerEnhancedCode(respuestaOriginal);

  if (/Missing credentials|PLAIN/i.test(respuestaOriginal)) {
    return {
      tipo: VALIDACION,
      codigoSmtp: null,
      codigoEnhanced: null,
      categoria: "CONFIGURACION",
      reintentable: false,
      mensaje: "Falta la clave SMTP. Complete usuario y clave en Correo SMTP, o vuelva a escribir la clave si la base ya estaba guardada.",
      respuestaOriginal,
    };
  }

  if (/ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ECONNRESET|ESOCKET/i.test(String(e?.code || respuestaOriginal))) {
    return {
      tipo: TECNICO,
      codigoSmtp: null,
      codigoEnhanced: null,
      categoria: "CONEXION",
      reintentable: true,
      mensaje: "No se pudo conectar al servidor SMTP. Revise host, puerto, firewall y que el servidor esté disponible.",
      respuestaOriginal,
    };
  }

  if (/Invalid login|authentication|535|534|EAUTH/i.test(respuestaOriginal)) {
    return {
      tipo: VALIDACION,
      codigoSmtp: codigoSmtp || 535,
      codigoEnhanced,
      categoria: "AUTENTICACION",
      reintentable: false,
      mensaje:
        "El servidor SMTP rechazó el usuario o la clave. En Mailtrap producción use host live.smtp.mailtrap.io, usuario «api» y el API Token como clave (no la clave del login web).",
      respuestaOriginal,
    };
  }

  if (/self signed|certificate|UNABLE_TO_VERIFY/i.test(respuestaOriginal)) {
    return {
      tipo: TECNICO,
      codigoSmtp: null,
      codigoEnhanced: null,
      categoria: "TLS",
      reintentable: false,
      mensaje: "Error de certificado SSL/TLS con el servidor SMTP. Revise puerto y opción SSL.",
      respuestaOriginal,
    };
  }

  if (/Sin correo|destinatario|recipient/i.test(respuestaOriginal) && !codigoSmtp) {
    return {
      tipo: VALIDACION,
      codigoSmtp: null,
      codigoEnhanced: null,
      categoria: "DESTINATARIO_LOCAL",
      reintentable: false,
      mensaje: respuestaOriginal,
      respuestaOriginal,
    };
  }

  if (/PDF|adjunto|XML/i.test(respuestaOriginal) && !codigoSmtp) {
    return {
      tipo: VALIDACION,
      codigoSmtp: null,
      codigoEnhanced: null,
      categoria: "ADJUNTO",
      reintentable: false,
      mensaje: respuestaOriginal,
      respuestaOriginal,
    };
  }

  if (codigoSmtp || /[45]\.\d\.\d+/.test(respuestaOriginal) || /[45]\d{2}/.test(respuestaOriginal)) {
    const entrada =
      entradaCatalogo(codigoSmtp, codigoEnhanced) ||
      inferirPorTexto(respuestaOriginal) ||
      (codigoSmtp === 553
        ? CATALOGO_SMTP[553]
        : codigoSmtp === 554
          ? CATALOGO_SMTP[554]
          : codigoSmtp === 550
            ? CATALOGO_SMTP[550]
            : null);

    const titulo = entrada?.titulo || "Rechazo del servidor de correo destino";
    const categoria = entrada?.categoria || "SMTP_DESCONOCIDO";
    const reintentable = entrada?.reintentable ?? (codigoSmtp >= 400 && codigoSmtp < 500);

    const mensaje = formatearMensaje({
      codigoSmtp,
      codigoEnhanced,
      titulo,
      respuestaOriginal,
    });

    return {
      tipo: reintentable ? TECNICO : VALIDACION,
      codigoSmtp,
      codigoEnhanced,
      categoria,
      reintentable,
      mensaje,
      respuestaOriginal,
    };
  }

  return {
    tipo: TECNICO,
    codigoSmtp: null,
    codigoEnhanced: null,
    categoria: "GENERICO",
    reintentable: true,
    mensaje: `Error al enviar correo: ${respuestaOriginal}`,
    respuestaOriginal,
  };
}

/** Backoff exponencial con tope de 30 minutos. */
function backoffSeg(intentos = 1) {
  const base = Math.min(1800, 30 * 2 ** Math.max(0, intentos - 1));
  return base;
}

module.exports = {
  TECNICO,
  VALIDACION,
  CATALOGO_SMTP,
  CATALOGO_ENHANCED,
  extraerCodigoSmtp,
  extraerEnhancedCode,
  clasificarExcepcion,
  backoffSeg,
};
