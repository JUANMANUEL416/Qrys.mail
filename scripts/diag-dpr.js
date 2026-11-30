require("dotenv").config();
const { sql } = require("../src/db/pool");
const pool = require("../src/db/pool");

async function spqJson(cnx, modelo, metodo, parametros) {
  const sobre = JSON.stringify({
    MODELO: modelo,
    METODO: metodo,
    USUARIO: "MICROSERVICIO",
    PARAMETROS: parametros,
  });
  return cnx.request().input("JSON", sql.NVarChar(sql.MAX), sobre).execute("SPQ_Json");
}

async function main() {
  const cnx = await pool.obtener("PCEM");
  const cns = process.argv[2] || "06C00022890";

  const ter = await cnx.request().query(`
    SELECT TER.RAZONSOCIAL, TER.NIT, TER.DIRECCION, TER.TELEFONOS, CIU.NOMBRE CIUDAD, TER.EMAIL
    FROM DBO.TER
    LEFT JOIN DBO.CIU ON CIU.CIUDAD = TER.CIUDAD
    WHERE TER.IDTERCERO = LTRIM(RTRIM(COALESCE(DBO.FNK_VALORVARIABLE('IDTERCEROINSTALADO'), '')))
  `);
  console.log("TER instalado:", ter.recordset?.[0]);

  const res = await spqJson(cnx, "FNOT_IMPRESION", "DATOSFNOT", { CNSFNOT: cns });
  console.log("DATOSFNOT rs2:", res.recordsets?.[2]?.[0]);

  const fs = await cnx.request().query(`SELECT LTRIM(RTRIM(COALESCE(DBO.FNK_VALORVARIABLE('FACTSEDE'), ''))) AS V`);
  console.log("FACTSEDE:", fs.recordset?.[0]?.V);

  await pool.cerrarTodo();
}
main();
