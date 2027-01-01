// Used by both the browser and the server, so it must not import anything server-only.

const toWesternDigits = (value: string) =>
  value.replace(/[૦-૯]/g, (d) => String(d.charCodeAt(0) - 0x0ae6));

/** Accepts +91, a leading 0, spaces, dashes and Gujarati digits. Returns ten digits or null. */
export function normalizeMobile(value: string): string | null {
  const digits = toWesternDigits(value).replace(/[\s\-().]/g, "");
  return /^(?:\+?91|0)?([6-9]\d{9})$/.exec(digits)?.[1] ?? null;
}

/**
 * What a mobile field may hold after typing or pasting: digits only, never more than ten.
 * `previous` is what it held before, so an eleventh digit is ignored wherever it is typed.
 */
export function limitMobileInput(value: string, previous = ""): string {
  const text = toWesternDigits(value);
  const digits = text.replace(/\D/g, "");
  if (/^\s*\+\s*91/.test(text)) return digits.slice(2, 12);
  if (previous.length === 10 && isOneDigitMore(digits, previous)) {
    // A 0 or the country code typed although the field already shows +91. Ignoring the eleventh
    // digit here would leave 9198765432: a wrong number that looks right. The price is that a real
    // number starting with 91 loses those digits after one digit too many; the form refuses it then.
    if (digits.startsWith(previous) && previous.startsWith("0")) return digits.slice(1);
    if (digits.startsWith(previous) && /^91[6-9]/.test(previous)) return digits.slice(2);
    return previous;
  }
  // Longer text at once was pasted or filled in, and replaces whatever was there.
  if (digits.length > 10 && /^91[6-9]/.test(digits)) return digits.slice(2, 12);
  if (digits.length > 10 && digits.startsWith("0")) return digits.slice(1, 11);
  return digits.slice(0, 10);
}

/** True when leaving out one digit of `digits` gives `previous`: somebody typed one digit. */
function isOneDigitMore(digits: string, previous: string) {
  if (digits.length !== previous.length + 1) return false;
  let i = 0;
  while (i < previous.length && digits[i] === previous[i]) i++;
  return digits.slice(i + 1) === previous.slice(i);
}
