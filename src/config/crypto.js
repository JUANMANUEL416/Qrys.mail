const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const RAIZ = path.resolve(__dirname, "..", "..");
const RUTA_LLAVE = path.join(RAIZ, "data", "master.key");
const PREFIJO = "enc:v1:";

let llaveCache = null;

function obtenerLlave() {
  if (llaveCache) return llaveCache;

  const desdeEnv = (process.env.QRYS_MAIL_KEY || "").trim();
  if (desdeEnv) {
    const buf = Buffer.from(desdeEnv, "base64");
    if (buf.length !== 32) {
      throw new Error("QRYS_MAIL_KEY debe ser de 32 bytes en base64. Genere una con: npm run clave");
    }
    llaveCache = buf;
    return llaveCache;
  }

  if (fs.existsSync(RUTA_LLAVE)) {
    llaveCache = Buffer.from(fs.readFileSync(RUTA_LLAVE, "utf8").trim(), "base64");
    if (llaveCache.length !== 32) {
      throw new Error(`${RUTA_LLAVE} esta corrupto: la llave no mide 32 bytes.`);
    }
    return llaveCache;
  }

  fs.mkdirSync(path.dirname(RUTA_LLAVE), { recursive: true });
  llaveCache = crypto.randomBytes(32);
  fs.writeFileSync(RUTA_LLAVE, llaveCache.toString("base64"), { mode: 0o600 });
  return llaveCache;
}

function cifrar(texto) {
  if (texto === null || texto === undefined || texto === "") return "";
  if (estaCifrado(texto)) return texto;

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", obtenerLlave(), iv);
  const ct = Buffer.concat([cipher.update(String(texto), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return PREFIJO + [iv, tag, ct].map((b) => b.toString("base64")).join(":");
}

function descifrar(valor) {
  if (!valor) return "";
  if (!estaCifrado(valor)) return String(valor);

  const [iv, tag, ct] = valor.slice(PREFIJO.length).split(":").map((p) => Buffer.from(p, "base64"));
  const decipher = crypto.createDecipheriv("aes-256-gcm", obtenerLlave(), iv);
  decipher.setAuthTag(tag);

  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}

function estaCifrado(valor) {
  return typeof valor === "string" && valor.startsWith(PREFIJO);
}

module.exports = { cifrar, descifrar, estaCifrado, generarLlave: () => crypto.randomBytes(32).toString("base64") };
