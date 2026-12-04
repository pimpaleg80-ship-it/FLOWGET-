import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Printer,
  QrCode,
  RefreshCw,
  ScanFace,
  Share2,
  ShieldOff,
} from 'lucide-react';
import QRCode from 'qrcode';
import type { StudioEvent } from '../../shared/types/studio.ts';

interface EventQrCardProps {
  event: StudioEvent;
  onGenerateQr: (options: { pin?: string; expires_at?: string; regenerate?: boolean }) => Promise<void>;
  onRevokeQr: () => Promise<void>;
  onToggleFaceSearch: (enabled: boolean) => Promise<void>;
  onToggleDownloads: (enabled: boolean) => Promise<void>;
}

const ACCESS_HINTS: Record<StudioEvent['access_mode'], string> = {
  public: 'Guests scan and view immediately without logging in.',
  pin: 'Guests enter a quick PIN after scanning.',
  otp: 'Guests verify via a one-time code before opening.',
  private: 'Only you (the photographer) can view this album right now.',
};

async function createPrintableQrCardBlob(qrDataUrl: string, event: StudioEvent): Promise<Blob | null> {
  const qrImg = new Image();
  qrImg.src = qrDataUrl;
  await new Promise<void>((resolve, reject) => {
    qrImg.onload = () => resolve();
    qrImg.onerror = () => reject(new Error('QR image load failed'));
  });

  const canvas = document.createElement('canvas');
  canvas.width = 760;
  canvas.height = 980;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#fff0f6';
  ctx.fillRect(36, 36, canvas.width - 72, canvas.height - 72);

  ctx.fillStyle = '#7a0c2e';
  ctx.font = 'bold 28px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('FLUXGET ALBUM PASS', canvas.width / 2, 110);

  ctx.fillStyle = '#4a061b';
  ctx.font = 'bold 42px Inter, system-ui, sans-serif';
  ctx.fillText(event.name.slice(0, 28), canvas.width / 2, 175);

  ctx.fillStyle = '#6f4a56';
  ctx.font = '22px Inter, system-ui, sans-serif';
  ctx.fillText(`${event.event_date}${event.location ? ` · ${event.location.slice(0, 28)}` : ''}`, canvas.width / 2, 215);

  // White QR plaque
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(140, 265, 480, 480);
  ctx.strokeStyle = '#ffd814';
  ctx.lineWidth = 8;
  ctx.strokeRect(140, 265, 480, 480);

  ctx.drawImage(qrImg, 165, 290, 430, 430);

  ctx.fillStyle = '#7a0c2e';
  ctx.font = 'bold 26px Inter, system-ui, sans-serif';
  ctx.fillText('Scan with your camera to view & download photos', canvas.width / 2, 815);

  ctx.fillStyle = '#6f4a56';
  ctx.font = '18px Inter, system-ui, sans-serif';
  ctx.fillText(event.qr_url ?? '', canvas.width / 2, 865);

  return new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

export function EventQrCard({
  event,
  onGenerateQr,
  onRevokeQr,
  onToggleFaceSearch,
  onToggleDownloads,
}: EventQrCardProps) {
  const [pin, setPin] = useState('');
  const [expiresDate, setExpiresDate] = useState(event.qr_expires_at ? event.qr_expires_at.slice(0, 10) : '');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [qrPreview, setQrPreview] = useState<{ url: string; dataUrl: string } | null>(null);

  useEffect(() => {
    const targetUrl = event.qr_url;
    if (!targetUrl) return;
    let active = true;
    QRCode.toDataURL(targetUrl, {
      width: 360,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#4a061b', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setQrPreview({ url: targetUrl, dataUrl: url });
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, [event.qr_url]);

  const qrPngUrl = event.qr_url && qrPreview?.url === event.qr_url ? qrPreview.dataUrl : null;

  const slug = event.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'fluxget';

  const triggerDownload = (href: string, filename: string, revokeAfter = false) => {
    const a = document.createElement('a');
    a.href = href;
    a.download = filename;
    a.click();
    if (revokeAfter) window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  };

  const handleCopy = async () => {
    if (!event.qr_url) return;
    try {
      await navigator.clipboard.writeText(event.qr_url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard rejection.
    }
  };

  const handleShare = async () => {
    if (!event.qr_url || typeof navigator.share !== 'function') return;
    try {
      await navigator.share({
        title: event.name,
        text: `View photos & videos from ${event.name}`,
        url: event.qr_url,
      });
    } catch {
      // User dismissed share sheet.
    }
  };

  const handleDownloadSvg = async () => {
    if (!event.qr_url) return;
    const svg = await QRCode.toString(event.qr_url, {
      type: 'svg',
      margin: 2,
      color: { dark: '#4a061b', light: '#ffffff' },
    });
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    triggerDownload(url, `${slug}-qr.svg`, true);
  };

  const handleDownloadPng = async () => {
    if (!event.qr_url) return;
    const url = await QRCode.toDataURL(event.qr_url, {
      width: 800,
      margin: 2,
      color: { dark: '#4a061b', light: '#ffffff' },
    });
    triggerDownload(url, `${slug}-qr.png`);
  };

  const handleDownloadCard = async () => {
    if (!qrPngUrl) return;
    const blob = await createPrintableQrCardBlob(qrPngUrl, event);
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    triggerDownload(url, `${slug}-qr-card.png`, true);
  };

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const pinTooShort = event.access_mode === 'pin' && pin.trim().length < 4;
  const expiresIso = expiresDate ? new Date(`${expiresDate}T23:59:59.000Z`).toISOString() : undefined;
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <section className="fg-studio-card grid gap-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="!m-0 text-[17px] font-bold">2. QR Pass &amp; Guest Controls</h3>
          <p className="mt-0.5 mb-0 text-[13px]" style={{ color: 'var(--muted)' }}>
            {ACCESS_HINTS[event.access_mode]}
          </p>
        </div>
        <span className={`fg-studio-chip shrink-0 ${event.qr_url ? 'live' : ''}`}>
          <QrCode size={12} aria-hidden="true" />
          {event.qr_url ? 'QR Active' : event.share_status === 'revoked' ? 'Revoked' : 'Not issued'}
        </span>
      </div>

      <div className="flex flex-wrap items-start gap-4">
        <div
          className="relative grid h-32 w-32 shrink-0 place-items-center overflow-hidden rounded-2xl border-2 bg-white p-1.5"
          style={{ borderColor: event.qr_url ? 'var(--yellow)' : 'var(--line)' }}
          aria-label="Album QR code preview"
        >
          {qrPngUrl ? (
            <img src={qrPngUrl} alt={`QR code for ${event.name}`} className="h-full w-full object-contain" />
          ) : (
            <div className="grid place-items-center gap-1 text-center text-[11px]" style={{ color: 'var(--muted)' }}>
              <QrCode size={28} aria-hidden="true" />
              <span>Generate QR</span>
            </div>
          )}
        </div>

        <div className="grid min-w-[220px] flex-1 gap-2.5">
          {event.qr_url ? (
            <div className="flex flex-wrap items-center gap-2">
              <input
                readOnly
                aria-label="Public album share URL"
                className="fg-studio-input !min-h-[38px] min-w-[200px] flex-1 !py-1.5 text-[12.5px]"
                value={event.qr_url}
              />
              <button
                type="button"
                className="fg-btn flex shrink-0 items-center gap-1.5 !px-3.5 !py-2"
                aria-label="Copy share URL"
                onClick={() => void handleCopy()}
              >
                {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
              <a
                href={event.qr_url}
                target="_blank"
                rel="noreferrer"
                className="fg-btn flex shrink-0 items-center gap-1.5 !px-3 !py-2"
              >
                <ExternalLink size={14} aria-hidden="true" />
                <span>Open</span>
              </a>
            </div>
          ) : (
            <p className="m-0 text-[13px]" style={{ color: 'var(--muted)' }}>
              Generate a unique FLUXGET public share link &amp; QR code (never exposes your Drive folder IDs or tokens).
            </p>
          )}

          <div className="grid gap-2 sm:grid-cols-2">
            {event.access_mode === 'pin' && (
              <input
                className="fg-studio-input !min-h-[36px] !py-1 text-[12.5px]"
                placeholder="Set 4–12 digit guest PIN"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
              />
            )}
            <label className="grid gap-1 text-[12px] font-semibold" style={{ color: 'var(--muted)' }}>
              <span>Expires (optional)</span>
              <input
                type="date"
                className="fg-studio-input !min-h-[36px] !py-1 text-[12.5px]"
                value={expiresDate}
                onChange={(e) => setExpiresDate(e.target.value)}
              />
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            {!event.qr_url ? (
              <button
                type="button"
                disabled={busy || pinTooShort}
                className="fg-btn pri !px-4 !py-2 !text-[13px]"
                onClick={() =>
                  void runAction(() =>
                    onGenerateQr({ pin: pin.trim() || undefined, expires_at: expiresIso, regenerate: false }),
                  )
                }
              >
                Generate QR Pass
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="fg-btn pri flex items-center gap-1.5 !px-3.5 !py-2 !text-[12.5px]"
                  onClick={() => void handleDownloadPng()}
                >
                  <Download size={13} aria-hidden="true" />
                  PNG
                </button>
                <button
                  type="button"
                  className="fg-btn flex items-center gap-1.5 !px-3 !py-2 !text-[12.5px]"
                  onClick={() => void handleDownloadSvg()}
                >
                  <Download size={13} aria-hidden="true" />
                  SVG
                </button>
                <button
                  type="button"
                  className="fg-btn flex items-center gap-1.5 !px-3 !py-2 !text-[12.5px]"
                  onClick={() => void handleDownloadCard()}
                >
                  <Printer size={13} aria-hidden="true" />
                  Print Card
                </button>
                {canShare && (
                  <button
                    type="button"
                    className="fg-btn flex items-center gap-1.5 !px-3 !py-2 !text-[12.5px]"
                    onClick={() => void handleShare()}
                  >
                    <Share2 size={13} aria-hidden="true" />
                    Share
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy || pinTooShort}
                  className="fg-btn flex items-center gap-1.5 !px-3 !py-2 !text-[12.5px]"
                  onClick={() =>
                    void runAction(() =>
                      onGenerateQr({ pin: pin.trim() || undefined, expires_at: expiresIso, regenerate: true }),
                    )
                  }
                >
                  <RefreshCw size={13} aria-hidden="true" />
                  Regenerate
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className="fg-btn flex items-center gap-1.5 !px-3 !py-2 !text-[12.5px]"
                  onClick={() => void runAction(onRevokeQr)}
                >
                  <ShieldOff size={13} aria-hidden="true" />
                  Revoke QR
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2">
        <div
          className="flex items-center justify-between gap-3 rounded-2xl border p-3"
          style={{ borderColor: 'var(--line)', background: 'var(--blush)' }}
        >
          <div>
            <div className="text-[13px] font-semibold" style={{ color: 'var(--maroon)' }}>
              Original downloads
            </div>
            <div className="text-[11.5px]" style={{ color: 'var(--muted)' }}>
              Allow guests to download original photos &amp; videos.
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={event.downloads_enabled}
            disabled={busy}
            onClick={() => void runAction(() => onToggleDownloads(!event.downloads_enabled))}
            className={`fg-btn !px-3.5 !py-1.5 !text-[12px] ${event.downloads_enabled ? 'pri' : ''}`}
          >
            {event.downloads_enabled ? 'Allowed' : 'Blocked'}
          </button>
        </div>

        <div
          className="flex items-center justify-between gap-3 rounded-2xl border p-3"
          style={{ borderColor: 'var(--line)', background: 'var(--blush)' }}
        >
          <div className="flex items-center gap-2">
            <ScanFace size={17} style={{ color: 'var(--maroon)' }} aria-hidden="true" />
            <div>
              <div className="text-[13px] font-semibold" style={{ color: 'var(--maroon)' }}>
                Guest selfie finder
              </div>
              <div className="text-[11.5px]" style={{ color: 'var(--muted)' }}>
                Let guests snap a selfie to filter matches.
              </div>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={event.face_search_enabled}
            disabled={busy}
            onClick={() => void runAction(() => onToggleFaceSearch(!event.face_search_enabled))}
            className={`fg-btn !px-3.5 !py-1.5 !text-[12px] ${event.face_search_enabled ? 'pri' : ''}`}
          >
            {event.face_search_enabled ? 'On' : 'Off'}
          </button>
        </div>
      </div>
    </section>
  );
}
