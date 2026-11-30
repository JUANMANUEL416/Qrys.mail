/**
 * Construye el asunto del correo según Anexo Técnico DIAN (Colombia).
 *
 * Formato estricto, separado por punto y coma SIN espacios adicionales:
 *   NIT;RazónSocial;NúmeroFactura;CódigoDocumento;NombreComercial
 *
 * - NIT: emisor sin puntos ni guiones, incluyendo dígito de verificación.
 * - CódigoDocumento: "01" = Factura Electrónica de Venta.
 */

/**
 * Normaliza el NIT del emisor: quita puntos, guiones y espacios.
 * Si se proporciona DV y el NIT no termina en él, lo concatena.
 */
function normalizarNit(nit, dv) {
  let n = String(nit || "")
    .replace(/[.\-\s]/g, "")
    .trim();

  const digito = String(dv || "").replace(/\D/g, "");
  if (digito && n && !n.endsWith(digito)) {
    n = n + digito;
  }

  return n;
}

/**
 * Elimina punto y coma del texto para no romper la estructura del asunto DIAN.
 */
function sanitizarCampo(texto) {
  return String(texto || "")
    .replace(/;/g, " ")
    .trim();
}

/**
 * @param {object} params
 * @param {string} params.nit - NIT del emisor (puede incluir DV en el campo o aparte)
 * @param {string} [params.dv] - Dígito de verificación si viene separado
 * @param {string} params.razonSocial - Razón social legal del emisor
 * @param {string} params.numeroFactura - Consecutivo DIAN (prefijo + número, ej. SETT123)
 * @param {string} [params.codigoDocumento='01'] - Tipo documento DIAN
 * @param {string} params.nombreComercial - Nombre del establecimiento o marca
 * @returns {string} Asunto formateado
 */
function construirAsuntoDian({
  nit,
  dv,
  razonSocial,
  numeroFactura,
  codigoDocumento = "01",
  nombreComercial,
}) {
  const partes = [
    normalizarNit(nit, dv),
    sanitizarCampo(razonSocial),
    sanitizarCampo(numeroFactura),
    String(codigoDocumento || "01").padStart(2, "0").slice(0, 2),
    sanitizarCampo(nombreComercial),
  ];

  return partes.join(";");
}

/**
 * Construye el asunto a partir de la fila devuelta por SPQ_FTR_MAIL_COLA GET_DATOS.
 */
function asuntoDesdeDatos(datos) {
  return construirAsuntoDian({
    nit: datos.NIT_EMISOR,
    dv: datos.DV_EMISOR,
    razonSocial: datos.RAZON_SOCIAL,
    numeroFactura: datos.NUMERO_DIAN || datos.N_FACTURA,
    codigoDocumento: datos.CODIGO_DOCUMENTO || "01",
    nombreComercial: datos.NOMBRE_COMERCIAL,
  });
}

module.exports = { construirAsuntoDian, normalizarNit, asuntoDesdeDatos };
