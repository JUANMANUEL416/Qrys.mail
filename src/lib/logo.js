const fs = require("fs");
const path = require("path");

const RAIZ = path.resolve(__dirname, "..", "..");
const LOGOS_DIR = path.join(RAIZ, "data", "logos");

const EXT_MIME = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

const MAX_BYTES = 2 * 1024 * 1024;

function asegurarDirectorio() {
  fs.mkdirSync(LOGOS_DIR, { recursive: true });
}

function esRutaSegura(rutaRel) {
  if (!rutaRel || typeof rutaRel !== "string") return false;
  const normalizada = rutaRel.replace(/\\/g, "/");
  if (normalizada.includes("..")) return false;
  return /^data\/logos\/[A-Za-z0-9_-]{8,80}(\/[A-Za-z0-9_-]{8,80})?\.(png|jpe?g|gif|webp)$/i.test(normalizada);
}

function segmento(id, etiqueta) {
  const s = String(id || "").trim();
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(s)) {
    throw new Error(`${etiqueta} no válido para el logo.`);
  }
  return s;
}

/** El archivo solo puede ser el de este tenant, en su carpeta de servidor o en la ruta plana antigua. */
function coincide(rutaRel, tenantId, servidorId) {
  if (!esRutaSegura(rutaRel)) return false;
  const normalizada = String(rutaRel).replace(/\\/g, "/");
  const partes = normalizada.split("/");
  const archivo = partes[partes.length - 1];
  const stem = archivo.slice(0, archivo.lastIndexOf("."));
  if (stem !== String(tenantId || "").trim()) return false;
  if (partes.length === 3) return true;
  return partes.length === 4 && partes[2] === String(servidorId || "").trim();
}

function dentroDeLogos(abs) {
  const rel = path.relative(LOGOS_DIR, abs);
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function rutaAbsoluta(rutaRel) {
  if (!esRutaSegura(rutaRel)) return null;
  const abs = path.join(RAIZ, rutaRel.replace(/\//g, path.sep));
  if (!dentroDeLogos(abs)) return null;
  return fs.existsSync(abs) ? abs : null;
}

function mimeDesdeRuta(rutaRel) {
  const ext = path.extname(String(rutaRel || "")).toLowerCase();
  return EXT_MIME[ext] || "application/octet-stream";
}

function leerBuffer(rutaRel) {
  const abs = rutaAbsoluta(rutaRel);
  if (!abs) return null;
  return fs.readFileSync(abs);
}

function leerComoBase64(rutaRel, tenant = null) {
  if (tenant && !coincide(rutaRel, tenant.id, tenant.servidorId)) return null;
  const buf = leerBuffer(rutaRel);
  return buf ? buf.toString("base64") : null;
}

function borrarSiEsDelTenant(abs, tenantId) {
  if (!abs || path.basename(abs, path.extname(abs)) !== tenantId) return;
  if (!dentroDeLogos(abs)) return;
  try {
    if (fs.existsSync(abs)) fs.unlinkSync(abs);
  } catch {
    /* ya no existe */
  }
}

function eliminarPorTenant(tenantId, rutaActual, servidorId) {
  const id = String(tenantId || "").trim();
  if (!id) return;

  if (rutaActual && coincide(rutaActual, id, servidorId || "")) {
    borrarSiEsDelTenant(rutaAbsoluta(rutaActual), id);
  }

  for (const ext of Object.keys(EXT_MIME)) {
    borrarSiEsDelTenant(path.join(LOGOS_DIR, `${id}${ext}`), id);
    if (servidorId && /^[A-Za-z0-9_-]{8,80}$/.test(servidorId)) {
      borrarSiEsDelTenant(path.join(LOGOS_DIR, servidorId, `${id}${ext}`), id);
    }
  }
}

/**
 * Guarda imagen desde data URL (base64) y devuelve ruta relativa al proyecto.
 */
function guardarDesdeDataUrl(tenantId, dataUrl, servidorId) {
  const id = segmento(tenantId, "Tenant");
  const srv = segmento(servidorId, "Servidor");

  const match = String(dataUrl || "").match(/^data:(image\/(?:png|jpeg|gif|webp));base64,(.+)$/i);
  if (!match) throw new Error("Formato de imagen no válido. Use PNG, JPG, GIF o WEBP.");

  const mime = match[1].toLowerCase();
  const base64 = match[2];
  const buffer = Buffer.from(base64, "base64");

  if (!buffer.length) throw new Error("La imagen está vacía.");
  if (buffer.length > MAX_BYTES) throw new Error("El logo no puede superar 2 MB.");

  const ext =
    mime === "image/png"
      ? ".png"
      : mime === "image/gif"
        ? ".gif"
        : mime === "image/webp"
          ? ".webp"
          : ".jpg";

  const dir = path.join(LOGOS_DIR, srv);
  fs.mkdirSync(dir, { recursive: true });
  eliminarPorTenant(id, null, srv);

  const nombre = `${id}${ext}`;
  const abs = path.join(dir, nombre);
  fs.writeFileSync(abs, buffer);

  return `data/logos/${srv}/${nombre}`.replace(/\\/g, "/");
}

function htmlInline(rutaRel) {
  const abs = rutaAbsoluta(rutaRel);
  if (!abs) return "";
  const mime = mimeDesdeRuta(rutaRel);
  const b64 = fs.readFileSync(abs).toString("base64");
  return `<img src="data:${mime};base64,${b64}" alt="Logo" style="max-height:72px;margin-bottom:12px" />`;
}

function adjuntoCid(rutaRel, cid = "tenant-logo", tenant = null) {
  if (tenant && !coincide(rutaRel, tenant.id, tenant.servidorId)) return null;
  const abs = rutaAbsoluta(rutaRel);
  if (!abs) return null;
  return {
    filename: path.basename(abs),
    path: abs,
    cid,
  };
}

module.exports = {
  LOGOS_DIR,
  esRutaSegura,
  coincide,
  rutaAbsoluta,
  mimeDesdeRuta,
  leerBuffer,
  leerComoBase64,
  guardarDesdeDataUrl,
  eliminarPorTenant,
  htmlInline,
  adjuntoCid,
};
