const path = require("path");
const winston = require("winston");
require("winston-daily-rotate-file");

const RAIZ = path.resolve(__dirname, "..", "..");

const formato = winston.format.combine(
  winston.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),
  winston.format.errors({ stack: true }),
  winston.format.printf(({ timestamp, level, message, tenant, doc, stack }) => {
    const ctx = [tenant && `[${tenant}]`, doc && `[${doc}]`].filter(Boolean).join("");
    return `${timestamp} ${level.toUpperCase().padEnd(5)} ${ctx}${ctx ? " " : ""}${message}${stack ? `\n${stack}` : ""}`;
  })
);

const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || "info",
  format: formato,
  transports: [
    new winston.transports.Console(),
    new winston.transports.DailyRotateFile({
      dirname: path.join(RAIZ, "logs"),
      filename: "qrys-mail-%DATE%.log",
      datePattern: "YYYY-MM-DD",
      maxFiles: "30d",
      zippedArchive: true,
    }),
  ],
});

logger.para = (tenant, doc) => ({
  error: (msg, meta) => logger.error(msg, { tenant, doc, ...meta }),
  warn: (msg, meta) => logger.warn(msg, { tenant, doc, ...meta }),
  info: (msg, meta) => logger.info(msg, { tenant, doc, ...meta }),
  debug: (msg, meta) => logger.debug(msg, { tenant, doc, ...meta }),
});

module.exports = logger;
