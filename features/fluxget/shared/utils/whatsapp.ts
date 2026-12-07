export function buildWhatsAppContactUrl(message: string): string {
  const raw = (import.meta.env.VITE_WHATSAPP_NUMBER as string | undefined) ?? '';
  const digits = raw.replace(/[^\d]/g, '');
  const text = encodeURIComponent(message);
  return digits ? `https://wa.me/${digits}?text=${text}` : `https://wa.me/?text=${text}`;
}
