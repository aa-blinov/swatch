const SYMBOLS: Record<string, string> = {
  KZT: "₸", RUB: "₽", USD: "$", EUR: "€", UZS: "so'm", KGS: "с",
};

let currentCurrency = "KZT";
try {
  currentCurrency = localStorage.getItem("swatch-currency") || "KZT";
} catch { /* noop */ }

export function setCurrency(code: string | null | undefined) {
  currentCurrency = code || "KZT";
  try { localStorage.setItem("swatch-currency", currentCurrency); } catch { /* noop */ }
}

export function getCurrency(): string {
  return currentCurrency;
}

export function symbolOf(code: string): string {
  return SYMBOLS[code] || code;
}

export function currencySymbol(): string {
  return SYMBOLS[currentCurrency] || currentCurrency;
}
