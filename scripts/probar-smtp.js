/**
 * Prueba SMTP sin panel admin.
 *
 * PowerShell (pegue su token en SMTP_PASS):
 *   $env:SMTP_HOST="live.smtp.mailtrap.io"
 *   $env:SMTP_PORT="587"
 *   $env:SMTP_PASS="<SU_TOKEN>"
 *   $env:SMTP_FROM="sistemas@artmedica.com.co"
 *   $env:SMTP_TO="JOSEMANUEL_416@HOTMAIL.COM"
 *   npm run probar-smtp
 */
require("dotenv").config();
const nodemailer = require("nodemailer");

const host = process.env.SMTP_HOST || "live.smtp.mailtrap.io";
const port = Number(process.env.SMTP_PORT || 587);
const user = process.env.SMTP_USER || "api";
const pass = String(process.env.SMTP_PASS || "").trim();
const from = process.env.SMTP_FROM || "sistemas@artmedica.com.co";
const to = process.env.SMTP_TO || process.env.SMTP_DESTINO || "";

async function main() {
  if (!pass) {
    console.error("Falta SMTP_PASS (API Token de Mailtrap).");
    process.exit(1);
  }
  if (!to) {
    console.error("Falta SMTP_TO (correo destino de la prueba).");
    process.exit(1);
  }

  const mailtrapLive = host.toLowerCase().includes("live.smtp.mailtrap.io");
  const smtpUser = mailtrapLive ? "api" : user;

  console.log("--- Prueba SMTP ---");
  console.log("Host:", host);
  console.log("Puerto:", port);
  console.log("Usuario:", smtpUser, mailtrapLive && user !== "api" ? `(ignorado «${user}», Mailtrap usa «api»)` : "");
  console.log("From:", from);
  console.log("To:", to);
  console.log("");

  const transport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: mailtrapLive || port === 587,
    auth: { user: smtpUser, pass },
    connectionTimeout: 30000,
    greetingTimeout: 30000,
  });

  try {
    console.log("1/2 Verificando credenciales (EHLO + AUTH)…");
    await transport.verify();
    console.log("   OK — autenticación aceptada.");

    console.log("2/2 Enviando correo de prueba…");
    const info = await transport.sendMail({
      from,
      to,
      subject: "Prueba Qrys.Mail — SMTP Mailtrap",
      text: "Si recibe este correo, la conexión SMTP está correcta.",
      html: "<p>Si recibe este correo, la conexión SMTP está <strong>correcta</strong>.</p>",
    });
    console.log("   OK — enviado.");
    console.log("   messageId:", info.messageId || "(sin id)");
    if (info.response) console.log("   respuesta:", info.response);
  } catch (e) {
    console.error("");
    console.error("FALLÓ:", e.code || "ERROR");
    if (e.responseCode) console.error("Código SMTP:", e.responseCode);
    if (e.response) console.error("Respuesta:", e.response);
    console.error("Mensaje:", e.message);
    process.exit(1);
  } finally {
    transport.close();
  }
}

main();
