require("dotenv").config();
const store = require("../src/config/store");
const pool = require("../src/db/pool");

async function main() {
  const cnx = await pool.obtener("PCEM");
  const r = await cnx.request().query(`
    SELECT C.TIPODOC, C.CNSDOC, C.ESTADO, C.INTENTOS, C.MENSAJE, C.WORKER, C.F_TOMADO
    FROM DBO.FTR_MAIL_COLA C
    WHERE C.CNSDOC IN ('2200000587','06C00022890','06C00023056')
       OR C.F_ULT_CAMBIO >= DATEADD(DAY,-1,GETDATE())
    ORDER BY C.F_ULT_CAMBIO DESC;

    SELECT F.CNSFCT, F.N_FACTURA, F.FACTE, F.ESTADO,
           (SELECT COUNT(1) FROM DBO.FTR_DOCS D WHERE D.N_FACTURA=F.N_FACTURA AND LEN(COALESCE(D.DOCBASE64,''))>100) AS TIENE_PDF
    FROM DBO.FTR F WHERE F.CNSFCT='2200000587';

    SELECT N.CNSFNOT, N.CLASE, N.FACTE, N.ESTADO, E.NOTIFICADO, E.ATTACHED_DOCNAME
    FROM DBO.FNOT N
    LEFT JOIN DBO.FTRE E ON E.FTRN_FACTURA=N.N_FACTURA AND E.N_FACTURA=N.CNSFNOT
    WHERE N.CNSFNOT IN ('06C00022890','06C00023056');
  `);
  console.log("COLA:", JSON.stringify(r.recordsets[0], null, 2));
  console.log("FTR:", JSON.stringify(r.recordsets[1], null, 2));
  console.log("FNOT:", JSON.stringify(r.recordsets[2], null, 2));

  try {
    const sp = await cnx.request().input("JSON", require("mssql").NVarChar, JSON.stringify({
      MODELO: "FTR_MAIL_COLA", METODO: "TOMAR_LOTE", USUARIO: "TEST",
      PARAMETROS: { WORKER: "diag-test", LOTE: 5, WATCHDOG_MIN: 90, MAX_INTENTOS: 5, SOLO_PRIORITARIAS: 0 }
    })).execute("SPQ_FTR_MAIL_COLA");
    console.log("TOMAR_LOTE:", JSON.stringify(sp.recordset, null, 2));
  } catch (e) {
    console.log("TOMAR_LOTE error:", e.message);
  }
  await pool.cerrarTodo();
}
main();
