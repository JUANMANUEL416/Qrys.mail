const QRCode = require("qrcode");
const { jsPDF } = require("jspdf");
const { toCurrency } = require("./toCurrency");

const fuente = "helvetica";
const negrita = "bold";
const normal = "normal";
const limite = 280;

let x = 40;
let y = 12;
let splitText = "";

function addPiepagina(doc, limitePag, currentPage) {
  const yy = limitePag + 1;
  doc.setFontSize(8);
  doc.setFont("helvetica", "normal");
  doc.text(180, yy, `Pág. No.${currentPage}`, "left");
}

function addtitulofact(doc, ftrtitu, logo, dpr, qrImg) {
  doc.setFont(fuente, normal);
  if (logo) {
    const src = String(logo).startsWith("data:") ? logo : `data:image/png;base64,${logo}`;
    doc.addImage(src, "PNG", 10, 8, 30, 22, undefined, "FAST");
  }
  if (qrImg) doc.addImage(qrImg, "JPEG", 177, 8, 25, 25, undefined, "FAST");

  doc.setFontSize(12);
  doc.setFont(fuente, negrita);
  doc.text(x, y, `${dpr.RAZONSOCIAL || ""}`);
  doc.setFont(fuente, normal);
  doc.setFontSize(8);
  y += 7;
  doc.text(`${dpr.NIT || ""}`, x, y);
  y += 4;
  doc.text(`Direccion: ${dpr.DIRECCION || ""}`, x, y);
  y += 4;
  doc.text(`Teléfonos: ${dpr.TELEFONOS || ""}`, x, y);
  y += 4;
  doc.text(dpr.CIUDAD || "", x, y);
  y += 4;
  doc.text(dpr.EMAIL || "", x, y);

  doc.line(115, y - 4, 175, y - 4);
  doc.line(115, y - 4, 115, y + 1);
  doc.line(175, y - 4, 175, y + 1);

  doc.setFont(fuente, negrita);
  doc.setFontSize(11);
  if (ftrtitu.CLASE === "C") {
    doc.text(116, y, "NOTA CREDITO: ", "left");
  } else {
    doc.text(116, y, "NOTA  DEBITO: ", "left");
  }
  doc.text(174, y, `${ftrtitu.CNSFNOT || ""}`, "right");
  y += 1;
  doc.line(115, y, 175, y);
  y += 5;
  doc.setFontSize(8);
  doc.text(120, y, "Fecha Nota:", "left");
  doc.text(145, y, `${ftrtitu.F_NOTA || ""}`, "left");
  doc.text(160, y, `${ftrtitu.H_NOTA || ""}`, "left");
  y += 1;
  const yt = y;
  doc.line(12, y, 200, y);
  y += 3;
  doc.setFontSize(7);
  doc.text(15, y, "Factura No.:", "left");
  doc.text(50, y, "Tercero:", "left");
  doc.setFont(fuente, normal);
  doc.text(32, y, `${ftrtitu.N_FACTURA || ""}`, "left");
  doc.text(62, y, `${ftrtitu.NIT || ""}`, "left");

  splitText = doc.splitTextToSize(`${ftrtitu.RAZONSOCIAL || ""}`, 120);
  doc.setFont(fuente, normal);
  doc.text(splitText, 82, y);

  y += 5;
  doc.text(15, y, "Observción:", "left");
  y += 5;
  splitText = doc.splitTextToSize(ftrtitu.OBSERVACION || "", 160);
  doc.text(20, y, splitText, "left");
  y += 5 * splitText.length;
  doc.line(12, yt, 12, y);
  doc.line(200, yt, 200, y);
  doc.line(12, y, 200, y);
  y += 3;
  doc.setFont(fuente, negrita);
  doc.setFontSize(7);
  doc.text(15, y, "ITEM", "left");
  doc.text(50, y, "DETALLE", "left");
  doc.text(130, y, "VALOR", "left");
  doc.text(145, y, "%IVA", "left");
  doc.text(153, y, "VALOR IVA", "left");
  doc.text(168, y, "CANTIDAD", "left");
  doc.text(183, y, "VALOR TOTAL", "left");
  y += 1;
  doc.line(12, y, 200, y);
  y += 5;
}

/**
 * Genera el PDF de nota crédito/débito (formato único Colombia).
 * @param {object} ftrtitu - Cabecera (FNOT_IMPRESION rs0)
 * @param {array} ftrDet - Detalle (FNOT_IMPRESION rs1)
 * @param {string|null} logo - Logo base64
 * @param {object} dpr - Datos del prestador
 * @returns {import('jspdf').jsPDF}
 */
async function FormatoFnot01(ftrtitu, ftrDet, logo, dpr) {
  x = 40;
  y = 12;
  splitText = "";

  const doc = new jsPDF("portrait", "mm", "a4", true);
  let currentPage = doc.internal.getNumberOfPages();
  let limitePag = limite;

  const qrText = ftrtitu.CODQR;
  let qrImg = null;
  if (qrText) {
    try {
      qrImg = await QRCode.toDataURL(String(qrText), {
        errorCorrectionLevel: "H",
        margin: 0,
        width: 500,
      });
    } catch {
      qrImg = null;
    }
  }

  doc.setFontSize(6);
  doc.setFont(fuente, negrita);
  doc.text(8, 100, "Desarollado por IX Colombia S.A.S -Nit 830108151-0", null, 90);
  doc.setFontSize(6);
  doc.setFont(fuente, negrita);

  if (ftrtitu.ESTADO !== "OK" || ftrtitu.DEMO === "DEMO") {
    doc.setFontSize(60);
    if (ftrtitu.DEMO === "DEMO") {
      const c = doc.getTextColor();
      doc.setTextColor(220);
      doc.setFont(fuente, normal);
      doc.text(55, 250, "Documento No Valido", null, 65);
      doc.text(50, 200, "Demo Krystalos", null, 65);
      doc.setTextColor(c);
    } else {
      doc.setFont(fuente, negrita);
      doc.text(90, 180, `${ftrtitu.ESTADO}`, null, 65);
    }
  }

  addtitulofact(doc, ftrtitu, logo, dpr || {}, qrImg);
  doc.setFont(fuente, normal);
  doc.setFontSize(6);

  for (const s of ftrDet || []) {
    const desc = String(s.DESCRIPCION || "").substring(0, 60);
    doc.text(15, y, `${s.IDSERVICIO || ""}`, "left");
    doc.text(35, y, desc, "left");
    doc.text(130, y, `${toCurrency(s.VR_UNITARIO).substring(1, 20) || ""}`, "left");
    doc.text(147, y, `${toCurrency(s.PIVA) || "0.00"}`, "left");
    doc.text(160, y, `${toCurrency(s.VALORIVA) || "0.00"}`, "left");
    doc.text(170, y, `${s.CANTIDAD || "0"}`, "left");
    doc.text(183, y, `${toCurrency(s.VR_TOTAL).substring(1, 20) || "0.00"}`, "left");
    y += 1;
    doc.line(12, y, 200, y);
    y += 4;
    if (y + 5 >= limitePag) {
      addPiepagina(doc, limitePag, currentPage);
      doc.addPage();
      doc.setPage(++currentPage);
      y = 12;
      addtitulofact(doc, ftrtitu, logo, dpr || {}, qrImg);
      doc.setFont(fuente, normal);
      doc.setFontSize(6);
    }
  }

  doc.line(12, y - 4, 200, y - 4);
  const yt = y - 4;
  doc.setFont(fuente, negrita);
  doc.setFontSize(8);
  doc.text(15, y, "TOTAL:", "left");
  doc.setFont(fuente, normal);
  splitText = doc.splitTextToSize(ftrtitu.VLR_LETRAS || "", 120);
  doc.text(30, y, splitText, "left");
  doc.text(160, y, `${toCurrency(ftrtitu.VR_TOTAL).substring(1, 20) || "0.00"}`, "left");
  y += 5 * (splitText.length - 1);
  y += 3;
  doc.line(12, yt, 12, y);
  doc.line(200, yt, 200, y);
  doc.line(12, y, 200, y);
  y += 3;

  if (y + 25 >= limitePag) {
    addPiepagina(doc, limitePag, currentPage);
    doc.addPage();
    doc.setPage(++currentPage);
    y = 12;
    addtitulofact(doc, ftrtitu, logo, dpr || {}, qrImg);
    doc.setFont(fuente, normal);
    doc.setFontSize(6);
  }

  doc.line(12, y, 200, y);
  doc.line(12, y, 12, y + 20);
  doc.line(15, y + 15, 47, y + 15);
  doc.text(25, y + 12, `${ftrtitu.USUARIO || ""}`, "center");
  doc.text(25, y + 19, "Elaborada", "center");
  doc.line(50, y, 50, y + 20);
  doc.line(55, y + 15, 97, y + 15);
  doc.text(75, y + 19, "Revisada", "center");
  doc.line(100, y, 100, y + 20);
  doc.line(105, y + 15, 147, y + 15);
  doc.text(125, y + 19, "Autorizada", "center");
  doc.line(150, y, 150, y + 20);
  doc.line(155, y + 15, 197, y + 15);
  doc.text(175, y + 19, "Contabilizada", "center");
  doc.line(200, y, 200, y + 20);
  doc.line(12, y + 20, 200, y + 20);
  y += 24;
  doc.text(100, y, `CUDE: ${ftrtitu.CUFE || ""}`, "center");

  if (currentPage > 1) {
    addPiepagina(doc, limitePag, currentPage);
  }

  return doc;
}

module.exports = { FormatoFnot01 };
