require("dotenv").config();
const pool = require("../src/db/pool");
const { cola } = require("../src/db/cola");

const CNSFNOT = process.argv[2] || "06C00022890";

async function main() {
  const cnx = await pool.obtener("PCEM");

  await cnx.request().input("CNS", CNSFNOT).query(`
    UPDATE E SET NOTIFICADO = 0, FECHA_NOTIFICADO = NULL
    FROM DBO.FTRE E
    INNER JOIN DBO.FNOT N ON E.FTRN_FACTURA = N.N_FACTURA AND E.N_FACTURA = N.CNSFNOT
    WHERE N.CNSFNOT = @CNS AND N.CLASE = 'C';

    UPDATE C SET ESTADO = 0, REPROCESAR = 1, PRIORIDAD = 1,
                 WORKER = NULL, F_TOMADO = NULL, F_PROXINTENTO = NULL,
                 MENSAJE = 'Reenvío prueba PDF', F_ULT_CAMBIO = SYSDATETIME()
    FROM DBO.FTR_MAIL_COLA C
    WHERE C.TIPODOC = 'NC' AND C.CNSDOC = @CNS;

    IF @@ROWCOUNT = 0
      INSERT INTO DBO.FTR_MAIL_COLA (TIPODOC, CNSDOC, ESTADO, PRIORIDAD, REPROCESAR, F_ALTA, F_ULT_CAMBIO)
      SELECT 'NC', @CNS, 0, 1, 1, SYSDATETIME(), SYSDATETIME()
      WHERE EXISTS (SELECT 1 FROM DBO.FNOT WHERE CNSFNOT = @CNS AND CLASE = 'C');
  `);

  console.log(`NC ${CNSFNOT} marcada Sin envío y encolada con prioridad.`);

  await cola(cnx, "ENCOLAR", { TIPODOC: "NC", CNSDOC: CNSFNOT, PRIORIDAD: 1 });
  console.log("ENCOLAR OK");

  await pool.cerrarTodo();
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
