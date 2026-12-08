// Preserve existing stored values and password semantics for legacy clients.
// Username-only means a single input on compatible login pages, never passwordless RADIUS.
export function normalizeVoucherCreationMode(value: unknown): 'same' | 'different' | null {
  if (value === 'username-only' || value === 'same') return 'same';
  if (value === 'different') return 'different';
  return null;
}
