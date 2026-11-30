const fs = require("fs");
const path = require("path");
const { renderizarPlantilla } = require("../src/worker/prepararCorreo");

const vars = {
  LOGO_HTML:
    '<div style="display:inline-block;padding:12px 24px;background:#1f3c88;color:#fff;border-radius:4px;font-weight:600">LOGO INSTITUCIONAL</div>',
  ETIQUETA_DOCUMENTO: process.argv[2] || "Nota crédito electrónica",
  NUMERO_DIAN: process.argv[3] || "FV06C00022890",
  RAZON_SOCIAL: process.argv[4] || "COMITE DE ESTUDIOS MEDICOS S.A.S",
};

const html = renderizarPlantilla("templates/correo.html", vars);
const out = path.join(__dirname, "..", "data", "preview-correo.html");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html, "utf8");

console.log("Vista previa generada:");
console.log(out);
console.log("\nAbra ese archivo en el navegador (doble clic o arrastre a Chrome/Edge).");
