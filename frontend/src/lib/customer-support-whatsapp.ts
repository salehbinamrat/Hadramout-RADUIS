/** Only use an explicitly international company contact; never infer a country. */
export function normalizeCompanyWhatsApp(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!/^(?:\+|00)[0-9 ()-]+$/.test(raw)) return null;
  const digits = raw.replace(/^(?:\+|00)/, '').replace(/[ ()-]/g, '');
  if (!/^[1-9][0-9]{7,14}$/.test(digits) || digits === '6281234567890') return null;
  return digits;
}

/** User-entered recipient: international digits (with optional + or 00). */
export function normalizeVoucherWhatsAppRecipient(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!/^(?:\+|00)?[0-9 ()-]+$/.test(raw)) return null;
  const digits = raw.replace(/^(?:\+|00)/, '').replace(/[ ()-]/g, '');
  return /^[1-9][0-9]{7,14}$/.test(digits) ? digits : null;
}

/** Stored customer phones need a verified explicit international prefix. */
export function normalizeStoredCustomerWhatsApp(value: unknown): string | null {
  if (typeof value !== 'string' || !/^(?:\+|00)/.test(value.trim())) return null;
  return normalizeVoucherWhatsAppRecipient(value);
}

/** No country guessing or automatic sends for field customer contact links. */
export function storedCustomerWhatsAppLink(phone: unknown, text?: string): string | null {
  const recipient = normalizeStoredCustomerWhatsApp(phone);
  return recipient ? `https://wa.me/${recipient}${text ? `?text=${encodeURIComponent(text)}` : ''}` : null;
}
