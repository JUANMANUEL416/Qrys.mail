/**
 * Formato moneda Colombia (equivalente simplificado a toCurrency del front).
 */
function toCurrency(number, sinMoneda = false, entero = false) {
  const n = Number(number);
  if (!Number.isFinite(n)) {
    if (sinMoneda) return entero ? "0" : "0,00";
    return entero ? "$ 0" : "$ 0,00";
  }

  if (n === 0) {
    if (sinMoneda) return entero ? "0" : "0,00";
    return entero ? "$ 0" : "$ 0,00";
  }

  const fd = entero ? 0 : 2;
  if (sinMoneda) {
    return new Intl.NumberFormat("es-CO", {
      minimumFractionDigits: fd,
      maximumFractionDigits: fd,
    }).format(n);
  }

  return new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    minimumFractionDigits: fd,
    maximumFractionDigits: fd,
  }).format(n);
}

module.exports = { toCurrency };
