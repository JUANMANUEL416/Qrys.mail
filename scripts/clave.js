const { generarLlave } = require("../src/config/crypto");

console.log("");
console.log("Copie esta linea en el archivo .env:");
console.log("");
console.log(`QRYS_MAIL_KEY=${generarLlave()}`);
console.log("");
