const fs = require("fs");
const path = require("path");
const { asuntoDesdeDatos } = require("../mail/asuntoDian");
const { nombresPaqueteDian } = require("../mail/nombresDian");
const { crearZip } = require("../mail/zip");
const { generarPdfNota } = require("../pdf/generarNota");
const logoLib = require("../lib/logo");

const RAIZ = path.resolve(__dirname, "..", "..");

function etiquetaDocumento(tipodoc) {
  if (tipodoc === "NC") return "Nota crédito electrónica";
  if (tipodoc === "ND") return "Nota débito electrónica";
  return "Factura electrónica de venta";
}

/**
 * Lee el template HTML y reemplaza placeholders {{CLAVE}}.
 */
function renderizarPlantilla(rutaRelativa, vars) {
  const ruta = path.isAbsolute(rutaRelativa) ? rutaRelativa : path.join(RAIZ, rutaRelativa);

  if (!fs.existsSync(ruta)) {
    return `<p>Se adjunta ${vars.ETIQUETA_DOCUMENTO || "el documento electrónico"} <strong>${vars.NUMERO_DIAN || vars.N_FACTURA || ""}</strong>.</p>`;
  }

  let html = fs.readFileSync(ruta, "utf8");
  for (const [clave, valor] of Object.entries(vars)) {
    html = html.replace(new RegExp(`\\{\\{${clave}\\}\\}`, "g"), String(valor ?? ""));
  }
  return html;
}

function limpiarBase64(valor) {
  if (!valor) return null;
  const s = String(valor).trim();
  const idx = s.indexOf("base64,");
  return idx >= 0 ? s.slice(idx + 7) : s;
}

/**
 * Resuelve destinatario según entorno de la base.
 * - No producción (BDATA_PRODUCCION ≠ DB_NAME): siempre correo de pruebas.
 * - Producción: TER.EMAILRECIBOFE / TER.EMAIL del FTR.IDTERCERO.
 */
function resolverDestino(datos, cfgCorreo, esProduccion) {
  const pruebas = String(cfgCorreo.destinoPruebas || "").trim();
  if (!pruebas) {
    throw new Error("Configure el correo de pruebas (obligatorio).");
  }

  if (!esProduccion) {
    return pruebas;
  }

  const real = String(datos.EMAIL_DESTINO || "").trim();
  if (!real) {
    throw new Error(
      `El tercero ${datos.IDTERCERO || ""} (${datos.RAZON_DESTINATARIO || "sin nombre"}) no tiene correo en TER.EMAILRECIBOFE ni TER.EMAIL.`
    );
  }
  return real;
}

/**
 * Arma el ZIP DIAN con PDF y XML (nombres ad… / z…).
 */
async function armarZipDian(datos, cfgCorreo) {
  const nombres = nombresPaqueteDian(datos.NOMBRE_XML || datos.ATTACHED_DOCNAME);

  const pdfB64 = limpiarBase64(datos.PDF_BASE64);
  if (!pdfB64 || pdfB64.length < 100) {
    const tipo = ["NC", "ND"].includes(datos.TIPODOC) ? "nota" : "factura";
    throw new Error(`La ${tipo} no tiene PDF disponible para adjuntar.`);
  }

  const archivos = [
    {
      name: nombres.pdf,
      content: Buffer.from(pdfB64, "base64"),
    },
  ];

  if (cfgCorreo.adjuntarXml !== false) {
    if (!datos.XML_FACTURA) {
      const tipo = ["NC", "ND"].includes(datos.TIPODOC) ? "nota" : "factura";
      throw new Error(`La ${tipo} no tiene XML disponible para el paquete DIAN.`);
    }
    archivos.push({
      name: nombres.xml,
      content: Buffer.from(String(datos.XML_FACTURA), "utf8"),
    });
  }

  const zipBuffer = await crearZip(archivos);

  return {
    adjuntos: [
      {
        filename: nombres.zip,
        content: zipBuffer,
        contentType: "application/zip",
      },
    ],
    nombres,
  };
}

/**
 * Prepara el correo a partir de los datos de GET_DATOS.
 */
async function preparar(datos, cfgCorreo, { esProduccion = true, pool = null, tenant = null } = {}) {
  const tipodoc = datos.TIPODOC || "FV";

  if (
    (!datos.PDF_BASE64 || limpiarBase64(datos.PDF_BASE64)?.length < 100) &&
    (tipodoc === "NC" || tipodoc === "ND" || datos.GENERAR_PDF)
  ) {
    if (!pool) throw new Error("Se requiere conexión SQL para generar el PDF de la nota.");
    datos.PDF_BASE64 = await generarPdfNota(pool, datos.CNSDOC, tenant);
  }

  const asunto = asuntoDesdeDatos(datos);
  const etiqueta = etiquetaDocumento(tipodoc);
  const logoAdj = tenant?.logo ? logoLib.adjuntoCid(tenant.logo, `logo-${tenant.id}`, tenant) : null;

  const vars = {
    RAZON_SOCIAL: datos.RAZON_SOCIAL || "",
    NOMBRE_COMERCIAL: datos.NOMBRE_COMERCIAL || "",
    N_FACTURA: datos.N_FACTURA || "",
    NUMERO_DIAN: datos.NUMERO_DIAN || datos.N_FACTURA || "",
    NIT_EMISOR: datos.NIT_EMISOR || "",
    TIPODOC: tipodoc,
    ETIQUETA_DOCUMENTO: etiqueta,
    LOGO_HTML: logoAdj
      ? `<img src="cid:logo-${tenant.id}" alt="Logo" style="max-height:72px;margin-bottom:12px" />`
      : "",
    LOGO_RUTA: tenant?.logo || "",
  };

  const html = renderizarPlantilla(cfgCorreo.plantillaHtml, vars);
  const text = `${etiqueta} ${vars.NUMERO_DIAN} de ${vars.RAZON_SOCIAL}.`;

  const { adjuntos: adjuntosZip, nombres } = await armarZipDian(datos, cfgCorreo);
  const adjuntos = [...(logoAdj ? [logoAdj] : []), ...adjuntosZip];
  const destino = resolverDestino(datos, cfgCorreo, esProduccion);

  return { asunto, html, text, adjuntos, destino, vars, esProduccion, destinoOriginal: datos.EMAIL_DESTINO, nombres };
}

module.exports = { preparar, renderizarPlantilla, resolverDestino, armarZipDian, nombresPaqueteDian, etiquetaDocumento };

