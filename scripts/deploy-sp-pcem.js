require("dotenv").config();
const fs = require("fs");
const pool = require("../src/db/pool");

async function main() {
  const cnx = await pool.obtener("PCEM");
  let sql = fs.readFileSync("SQL/SPQ_FTR_MAIL_COLA.sql", "utf8");
  sql = sql.replace(/^\s*GO\s*$/gim, "").trim();
  await cnx.request().query(sql);
  console.log("SPQ_FTR_MAIL_COLA actualizado en PCEM");

  const lib = await cnx.request().query(`
    UPDATE DBO.FTR_MAIL_COLA
       SET ESTADO = 0, WORKER = NULL, F_TOMADO = NULL,
           MENSAJE = 'Liberado tras reinicio'
     WHERE ESTADO IN (1, 2, 3) AND WORKER IS NOT NULL
  `);
  console.log("Filas liberadas:", lib.rowsAffected?.[0] ?? 0);

  await pool.cerrarTodo();
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
