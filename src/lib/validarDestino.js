/** Validación previa de destino y adjuntos — sin llamar al servidor SMTP. */

const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function esEmailValido(email) {
  if (email == null) return false;
  const s = String(email).trim();
  if (!s || s.length > 254) return false;
  if (!RE_EMAIL.test(s)) return false;
  if (/[\s,;]/.test(s) || s.includes("..")) return false;
  const [local, dominio] = s.split("@");
  if (!local || !dominio || dominio.startsWith(".") || dominio.endsWith(".")) return false;
  return true;
}

function emailTercero(tercero) {
  return String(tercero?.EMAILRECIBOFE || tercero?.EMAIL || tercero?.EMAIL_DESTINO || "").trim();
}

function motivoCorreoTercero(tercero) {
  const email = emailTercero(tercero);
  if (!email) return "Sin correo en TER.EMAILRECIBOFE ni TER.EMAIL";
  if (!esEmailValido(email)) return `Correo con formato inválido: ${email}`;
  return null;
}

/**
 * Valida destinatario antes de preparar/enviar.
 * @returns {{ ok: true, destino: string } | { ok: false, mensaje: string }}
 */
function validarDestino(datos, cfgCorreo, esProduccion) {
  const pruebas = String(cfgCorreo?.destinoPruebas || "").trim();
  if (!pruebas) {
    return { ok: false, mensaje: "Configure el correo de pruebas (obligatorio)." };
  }

  if (!esProduccion) {
    if (!esEmailValido(pruebas)) {
      return { ok: false, mensaje: "El correo de pruebas no tiene un formato válido." };
    }
    return { ok: true, destino: pruebas };
  }

  const real = String(datos?.EMAIL_DESTINO || "").trim();
  if (!real) {
    return {
      ok: false,
      mensaje: `El tercero ${datos?.IDTERCERO || ""} (${datos?.RAZON_DESTINATARIO || "sin nombre"}) no tiene correo en TER.EMAILRECIBOFE ni TER.EMAIL.`,
    };
  }
  if (!esEmailValido(real)) {
    return {
      ok: false,
      mensaje: `Correo inválido para el tercero ${datos?.IDTERCERO || ""} (${datos?.RAZON_DESTINATARIO || "sin nombre"}): ${real}`,
    };
  }
  return { ok: true, destino: real };
}

function limpiarBase64(valor) {
  if (!valor) return null;
  const s = String(valor).trim();
  const idx = s.indexOf("base64,");
  return idx >= 0 ? s.slice(idx + 7) : s;
}

/**
 * Comprueba PDF/XML disponibles antes de generar adjuntos pesados.
 */
function validarAdjuntosPrevio(datos, cfgCorreo) {
  const tipodoc = datos?.TIPODOC || "FV";
  const tipo = ["NC", "ND"].includes(tipodoc) ? "nota" : "factura";

  const pdfB64 = limpiarBase64(datos?.PDF_BASE64);
  const necesitaGenerar =
    (!pdfB64 || pdfB64.length < 100) && (tipodoc === "NC" || tipodoc === "ND" || datos?.GENERAR_PDF);

  if (!necesitaGenerar && (!pdfB64 || pdfB64.length < 100)) {
    return { ok: false, mensaje: `La ${tipo} no tiene PDF disponible para adjuntar.` };
  }

  if (cfgCorreo?.adjuntarXml !== false && !necesitaGenerar && !datos?.XML_FACTURA) {
    return { ok: false, mensaje: `La ${tipo} no tiene XML disponible para el paquete DIAN.` };
  }

  return { ok: true };
}

module.exports = {
  esEmailValido,
  emailTercero,
  motivoCorreoTercero,
  validarDestino,
  validarAdjuntosPrevio,
};
