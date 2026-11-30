const fs = require("fs");
const { clasificarExcepcion } = require("./errores");

const API_BASE = "https://sandbox.api.mailtrap.io/api/send";

function adjuntoABase64(adj) {
  if (adj.content) {
    return Buffer.isBuffer(adj.content) ? adj.content.toString("base64") : Buffer.from(adj.content).toString("base64");
  }
  if (adj.path && fs.existsSync(adj.path)) {
    return fs.readFileSync(adj.path).toString("base64");
  }
  return null;
}

function mapearAdjuntos(adjuntos = []) {
  const salida = [];
  for (const adj of adjuntos) {
    const content = adjuntoABase64(adj);
    if (!content) continue;

    const item = {
      content,
      filename: adj.filename || "adjunto.bin",
      type: adj.contentType || "application/octet-stream",
      disposition: adj.cid ? "inline" : "attachment",
    };
    if (adj.cid) item.content_id = String(adj.cid).replace(/^<|>$/g, "");
    salida.push(item);
  }
  return salida;
}

function parsearEmail(fromAddr, fromName) {
  const email = String(fromAddr || "").trim();
  if (!email) throw new Error("Indique el remitente (from) para Mailtrap.");
  const nombre = String(fromName || "").trim();
  return nombre ? { email, name: nombre } : { email };
}

/**
 * Envía correo vía Mailtrap Sandbox API (token + sandbox/inbox id).
 */
async function enviarMailtrap({ cfg, destino, asunto, html, text, adjuntos = [] }) {
  const token = String(cfg.mailtrapToken || "").trim();
  const sandboxId = String(cfg.mailtrapSandboxId || "").trim();

  if (!token) throw new Error("Falta el API Token de Mailtrap.");
  if (!sandboxId) throw new Error("Falta el Sandbox ID (inbox id) de Mailtrap.");
  if (!destino) throw new Error("No hay destinatario.");

  const fromAddr = cfg.from || cfg.user || "facturacion@example.com";
  const body = {
    from: parsearEmail(fromAddr, cfg.fromName),
    to: [{ email: destino }],
    subject: asunto,
    html: html || undefined,
    text: text || undefined,
    category: "Qrys.Mail",
  };

  const mapped = mapearAdjuntos(adjuntos);
  if (mapped.length) body.attachments = mapped;

  const timeoutMs = Number(cfg.timeoutMs) || 60000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${API_BASE}/${encodeURIComponent(sandboxId)}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      const detalle =
        data?.errors?.join?.("; ") ||
        data?.message ||
        data?.error ||
        `HTTP ${res.status}`;
      throw new Error(`Mailtrap API: ${detalle}`);
    }

    if (data.success === false) {
      throw new Error(`Mailtrap API: ${data.errors?.join?.("; ") || "envío rechazado"}`);
    }

    return { messageId: data.message_ids?.[0] || null, provider: "mailtrap" };
  } catch (e) {
    if (e.name === "AbortError") {
      throw new Error("Mailtrap API: tiempo de espera agotado.");
    }
    const clasificacion = clasificarExcepcion(e);
    const err = new Error(clasificacion.mensaje);
    err.clasificacion = clasificacion;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { enviarMailtrap };
