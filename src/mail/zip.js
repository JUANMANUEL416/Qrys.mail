const archiver = require("archiver");
const { PassThrough } = require("stream");

/**
 * Crea un ZIP en memoria con los archivos indicados.
 * @param {{ name: string, content: Buffer }[]} archivos
 */
function crearZip(archivos) {
  return new Promise((resolve, reject) => {
    const archive = archiver("zip", { zlib: { level: 9 } });
    const stream = new PassThrough();
    const chunks = [];

    stream.on("data", (chunk) => chunks.push(chunk));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
    archive.on("error", reject);

    archive.pipe(stream);

    for (const archivo of archivos) {
      archive.append(archivo.content, { name: archivo.name });
    }

    archive.finalize();
  });
}

module.exports = { crearZip };
