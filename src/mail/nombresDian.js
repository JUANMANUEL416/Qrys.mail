/**
 * Nomenclatura DIAN del paquete adjunto (ejemplo sector asegurador):
 *   ZIP: z090020043501026900897391.zip
 *   PDF: ad090020043501026900897391.pdf
 *   XML: ad090020043501026900897391.xml
 *
 * El prefijo base proviene de FTRE.ATTACHED_DOCNAME (sin extensión).
 */
function nombresPaqueteDian(attachedDocName) {
  let stem = String(attachedDocName || "")
    .trim()
    .replace(/\.xml$/i, "")
    .replace(/\.zip$/i, "");

  if (!stem) {
    throw new Error("La factura no tiene ATTACHED_DOCNAME en FTRE (nombre DIAN del paquete).");
  }

  if (!/^ad/i.test(stem)) {
    const digitos = stem.replace(/\D/g, "");
    if (digitos.length >= 20) stem = `ad${digitos}`;
    else {
      throw new Error(
        `ATTACHED_DOCNAME inválido (${attachedDocName}). Se espera formato ad… (nombre DIAN del AttachedDocument).`
      );
    }
  }

  const sufijo = stem.slice(2);
  if (!/^\d+$/.test(sufijo)) {
    throw new Error(`ATTACHED_DOCNAME inválido (${attachedDocName}). El sufijo debe ser numérico.`);
  }

  return {
    stem,
    pdf: `${stem}.pdf`,
    xml: `${stem}.xml`,
    zip: `z${sufijo}.zip`,
  };
}

module.exports = { nombresPaqueteDian };
