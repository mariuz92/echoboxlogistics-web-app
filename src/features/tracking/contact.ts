/**
 * Links to call or message a person. Phone numbers are typed by people in many shapes ("+39 333 111 2222",
 * "333 1112222", "0039 333 1112222"), so they are turned into the international digits first.
 */

/** Digits of the number in international format, without "+", or null when it is not a usable number. */
export function internationalDigits(raw: string | null | undefined, defaultCountry = "39"): string | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  let digits = text.replace(/\D/g, "");
  if (!digits) return null;
  if (text.startsWith("+")) {
    // already international
  } else if (digits.startsWith("00")) {
    digits = digits.slice(2);
  } else {
    digits = defaultCountry + digits;
  }
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

/** tel: link, or null. */
export function telLink(raw: string | null | undefined, defaultCountry?: string): string | null {
  const digits = internationalDigits(raw, defaultCountry);
  return digits ? `tel:+${digits}` : null;
}

/** WhatsApp chat link with a ready-made message, or null. */
export function whatsappLink(raw: string | null | undefined, text: string, defaultCountry?: string): string | null {
  const digits = internationalDigits(raw, defaultCountry);
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : null;
}
