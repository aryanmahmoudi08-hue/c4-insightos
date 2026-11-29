/**
 * Phone numbers in the one shape Twilio and Sendblue both accept: E.164
 * ("+15551234567").
 *
 * Leads type their number however they like — "(555) 123-4567",
 * "555.123.4567", "+1 555 123 4567", "1-555-123-4567". A bare 10-digit number
 * is taken as US/Canada (+1), the business's market. Anything that cannot be
 * read as a dialable number returns null, so a bad number is skipped and
 * reported rather than sent to a carrier to fail.
 */
export function toE164(raw: string | null | undefined, defaultCountry = "1"): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;
  let full: string;
  if (hasPlus) full = digits;
  else if (digits.startsWith("00")) full = digits.slice(2);
  else if (defaultCountry === "1" && digits.length === 10) full = `1${digits}`;
  else if (defaultCountry === "1" && digits.length === 11 && digits.startsWith("1")) full = digits;
  else full = digits;
  // E.164: country code + subscriber, 8–15 digits, never starting with 0.
  if (full.length < 8 || full.length > 15 || full.startsWith("0")) return null;
  // NANP: area code and exchange cannot start with 0 or 1.
  if (
    full.startsWith("1") &&
    full.length === 11 &&
    (/^1[01]/.test(full) || /^1\d{3}[01]/.test(full))
  )
    return null;
  return `+${full}`;
}

/** "+15551234567" → "(555) 123-4567"; anything else as given. */
export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return "";
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}
