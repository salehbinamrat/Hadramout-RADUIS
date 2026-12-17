import QRCode from 'qrcode';

// Local encoding: payment links must never be sent to a third-party QR API.
export async function localPaymentQr(paymentLink: string): Promise<string> {
  if (!paymentLink) return '';
  try { return await QRCode.toDataURL(paymentLink, { width: 200, margin: 2 }); }
  catch { return ''; } // The payment link remains usable independently.
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function renderIsolationTemplate(tpl: string, vars: Record<string, string>, escape: boolean): string {
  return tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, k: string) => {
    const v = Object.hasOwn(vars, k) ? vars[k] : '';
    return escape ? escapeHtml(v) : v;
  });
}
