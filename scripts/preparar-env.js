/**
 * Completa .env en la primera instalación (QRYS_MAIL_KEY, SESSION_SECRET).
 * Uso: node scripts/preparar-env.js
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { generarLlave } = require("../src/config/crypto");

const RAIZ = path.resolve(__dirname, "..");
const RUTA_ENV = path.join(RAIZ, ".env");
const RUTA_EJEMPLO = path.join(RAIZ, ".env.example");

function leerLineas(ruta) {
  if (!fs.existsSync(ruta)) return [];
  return fs.readFileSync(ruta, "utf8").split(/\r?\n/);
}

function valorDe(lineas, clave) {
  const pref = `${clave}=`;
  const linea = lineas.find((l) => l.startsWith(pref));
  return linea ? linea.slice(pref.length).trim() : "";
}

function asignar(lineas, clave, valor) {
  const pref = `${clave}=`;
  let hecho = false;
  const out = lineas.map((l) => {
    if (l.startsWith(pref)) {
      hecho = true;
      return `${pref}${valor}`;
    }
    return l;
  });
  if (!hecho) out.push(`${pref}${valor}`);
  return out;
}

function main() {
  if (!fs.existsSync(RUTA_ENV)) {
    if (!fs.existsSync(RUTA_EJEMPLO)) {
      console.error("ERROR: Falta .env.example");
      process.exit(1);
    }
    fs.copyFileSync(RUTA_EJEMPLO, RUTA_ENV);
    console.log("Creado .env desde .env.example");
  }

  let lineas = leerLineas(RUTA_ENV);
  let cambio = false;

  if (!valorDe(lineas, "QRYS_MAIL_KEY")) {
    const rutaMaster = path.join(RAIZ, "data", "master.key");
    const llave =
      fs.existsSync(rutaMaster) && fs.readFileSync(rutaMaster, "utf8").trim()
        ? fs.readFileSync(rutaMaster, "utf8").trim()
        : generarLlave();
    lineas = asignar(lineas, "QRYS_MAIL_KEY", llave);
    cambio = true;
    console.log(fs.existsSync(rutaMaster) ? "QRYS_MAIL_KEY tomada de data/master.key" : "Generada QRYS_MAIL_KEY");
  }

  if (!valorDe(lineas, "SESSION_SECRET")) {
    lineas = asignar(lineas, "SESSION_SECRET", crypto.randomBytes(32).toString("hex"));
    cambio = true;
    console.log("Generada SESSION_SECRET");
  }

  if (cambio) {
    fs.writeFileSync(RUTA_ENV, `${lineas.join("\r\n").replace(/\r?\n$/, "")}\r\n`, "utf8");
  } else {
    console.log(".env ya estaba completo");
  }
}

main();
