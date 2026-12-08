import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Loader2, RefreshCw, ScanFace, SwitchCamera, Upload, X } from 'lucide-react';

export interface FaceScanModalProps {
  open: boolean;
  busy: boolean;
  accentColor: string;
  error?: string | null;
  onClose: () => void;
  onSubmitSelfie: (file: File) => Promise<void> | void;
}

type ScanTab = 'camera' | 'upload';

export function FaceScanModal(props: FaceScanModalProps) {
  if (!props.open) return null;
  return <FaceScanModalContent {...props} />;
}

function FaceScanModalContent({
  busy,
  accentColor,
  error,
  onClose,
  onSubmitSelfie,
}: FaceScanModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canUseCamera =
    typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

  const [tab, setTab] = useState<ScanTab>(canUseCamera ? 'camera' : 'upload');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraState, setCameraState] = useState<'starting' | 'ready' | 'error'>(
    canUseCamera ? 'starting' : 'error',
  );
  const [cameraError, setCameraError] = useState<string | null>(
    canUseCamera
      ? null
      : 'Live camera preview is unavailable in this browser. Upload or snap a photo below.',
  );
  const [capturedPreview, setCapturedPreview] = useState<string | null>(null);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);

  useEffect(() => {
    if (tab !== 'camera' || capturedPreview || !canUseCamera) {
      stopStream();
      return;
    }

    let cancelled = false;
    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 960 },
          height: { ideal: 1280 },
        },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          void video.play().catch(() => null);
        }
        setCameraError(null);
        setCameraState('ready');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : '';
        setCameraState('error');
        setCameraError(
          msg.toLowerCase().includes('denied') || msg.toLowerCase().includes('permission')
            ? 'Camera permission was denied. Allow camera access or use Take / Upload Photo.'
            : 'Could not open camera on this device. Use Take / Upload Photo instead.',
        );
      });

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [tab, facingMode, capturedPreview, canUseCamera, stopStream]);

  useEffect(() => {
    return () => {
      stopStream();
      if (capturedPreview) URL.revokeObjectURL(capturedPreview);
    };
  }, [stopStream, capturedPreview]);

  const handleCaptureAndScan = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight || busy) return;

    const maxSide = 960;
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (facingMode === 'user') {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, width, height);

    stopStream();
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const previewUrl = URL.createObjectURL(blob);
        setCapturedPreview(previewUrl);
        const file = new File([blob], `face-scan-${Date.now()}.jpg`, { type: 'image/jpeg' });
        void onSubmitSelfie(file);
      },
      'image/jpeg',
      0.9,
    );
  };

  const handleRetake = () => {
    if (capturedPreview) URL.revokeObjectURL(capturedPreview);
    setCapturedPreview(null);
    setCameraError(null);
    setCameraState(canUseCamera ? 'starting' : 'error');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Find my photos by face scan"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="grid w-full max-w-md gap-4 rounded-t-[26px] border bg-white p-5 shadow-2xl sm:rounded-[26px] sm:p-6"
        style={{
          borderColor: 'var(--line)',
          paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom, 0px))',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-white"
              style={{ background: accentColor }}
            >
              <ScanFace size={20} aria-hidden="true" />
            </div>
            <div>
              <h2 className="!m-0 text-[16px] font-bold" style={{ color: '#24131b' }}>
                Find your photos
              </h2>
              <p className="m-0 text-[12.5px]" style={{ color: 'var(--muted)' }}>
                Scan your face with camera or upload a selfie
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            aria-label="Close face scanner"
            onClick={onClose}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border bg-white text-[var(--muted)] hover:bg-[var(--blush)]"
            style={{ borderColor: 'var(--line)' }}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div
          className="grid grid-cols-2 gap-1 rounded-xl border p-1"
          style={{ borderColor: 'var(--line)', background: 'var(--blush)' }}
          role="tablist"
          aria-label="Face scan method"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'camera'}
            disabled={busy}
            onClick={() => {
              handleRetake();
              setTab('camera');
            }}
            className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-[13px] font-semibold transition-colors"
            style={{
              background: tab === 'camera' ? '#ffffff' : 'transparent',
              color: tab === 'camera' ? accentColor : 'var(--muted)',
              boxShadow: tab === 'camera' ? '0 1px 4px rgba(0,0,0,0.08)' : 'none',
            }}
          >
            <Camera size={15} aria-hidden="true" />
            Live Camera
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'upload'}
            disabled={busy}
            onClick={() => {
              stopStream();
              setTab('upload');
            }}
            className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-[13px] font-semibold transition-colors"
            style={{
              background: tab === 'upload' ? '#ffffff' : 'transparent',
              color: tab === 'upload' ? accentColor : 'var(--muted)',
              boxShadow: tab === 'upload' ? '0 1px 4px rgba(0,0,0,0.08)' : 'none',
            }}
          >
            <Upload size={15} aria-hidden="true" />
            Upload Photo
          </button>
        </div>

        {tab === 'camera' ? (
          <div className="grid gap-3">
            <div className="relative mx-auto aspect-[3/4] w-full max-w-[290px] overflow-hidden rounded-2xl bg-[#160a0f]">
              {capturedPreview ? (
                <img
                  src={capturedPreview}
                  alt="Captured selfie"
                  className="h-full w-full object-cover"
                />
              ) : (
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`h-full w-full object-cover ${facingMode === 'user' ? 'scale-x-[-1]' : ''}`}
                />
              )}

              {!capturedPreview && cameraState === 'ready' && (
                <div className="pointer-events-none absolute inset-0 grid place-items-center">
                  <svg viewBox="0 0 240 320" className="h-full w-full" aria-hidden="true">
                    <ellipse
                      cx="120"
                      cy="148"
                      rx="66"
                      ry="90"
                      fill="none"
                      stroke="rgba(255,255,255,0.85)"
                      strokeWidth="2.2"
                      strokeDasharray="7 6"
                    />
                  </svg>
                  <span className="absolute bottom-3 rounded-full bg-black/60 px-3 py-1 text-[11.5px] font-medium text-white backdrop-blur-sm">
                    Center your face inside the oval
                  </span>
                </div>
              )}

              {cameraState === 'starting' && !capturedPreview && (
                <div className="absolute inset-0 grid place-items-center bg-black/55 text-white">
                  <div className="grid justify-items-center gap-2 text-[13px]">
                    <Loader2 size={24} className="animate-spin" aria-hidden="true" />
                    <span>Starting camera…</span>
                  </div>
                </div>
              )}

              {busy && (
                <div className="absolute inset-0 grid place-items-center bg-black/65 text-white">
                  <div className="grid justify-items-center gap-2 text-[13.5px] font-semibold">
                    <Loader2 size={26} className="animate-spin" aria-hidden="true" />
                    <span>Scanning album faces…</span>
                  </div>
                </div>
              )}

              {cameraState === 'error' && !capturedPreview && (
                <div className="absolute inset-0 grid place-items-center p-5 text-center text-white">
                  <div className="grid justify-items-center gap-3">
                    <Camera size={28} className="opacity-75" aria-hidden="true" />
                    <p className="m-0 text-[13px] leading-relaxed text-white/90">{cameraError}</p>
                    <button
                      type="button"
                      onClick={() => setTab('upload')}
                      className="rounded-full bg-white px-4 py-2 text-[12.5px] font-bold text-[#24131b]"
                    >
                      Use Upload / Phone Camera
                    </button>
                  </div>
                </div>
              )}

              {!capturedPreview && cameraState === 'ready' && !busy && (
                <button
                  type="button"
                  aria-label="Switch front or back camera"
                  onClick={() => {
                    setCameraState('starting');
                    setFacingMode((prev) => (prev === 'user' ? 'environment' : 'user'));
                  }}
                  className="absolute right-3 top-3 grid h-11 w-11 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm hover:bg-black/75"
                >
                  <SwitchCamera size={18} aria-hidden="true" />
                </button>
              )}
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl px-3.5 py-2 text-[12.5px] font-semibold text-rose-800"
                style={{ background: '#fff1f2' }}
              >
                {error}
              </div>
            )}

            <div className="flex items-center gap-2">
              {capturedPreview ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRetake}
                  className="fg-btn flex min-h-[46px] flex-1 items-center justify-center gap-2 !text-[14px]"
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  Retake
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy || cameraState !== 'ready'}
                  onClick={handleCaptureAndScan}
                  className="fg-btn pri flex min-h-[46px] flex-1 items-center justify-center gap-2 !text-[14px]"
                  style={{ background: accentColor, borderColor: accentColor }}
                >
                  <Camera size={16} aria-hidden="true" />
                  {busy ? 'Scanning…' : 'Scan Face & Find Photos'}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid gap-3">
            <label
              className="fg-btn pri flex min-h-[48px] cursor-pointer items-center justify-center gap-2 !text-[14px]"
              style={{ background: accentColor, borderColor: accentColor }}
            >
              <Camera size={16} aria-hidden="true" />
              {busy ? 'Scanning…' : 'Take Selfie with Camera'}
              <input
                type="file"
                accept="image/*"
                capture="user"
                className="hidden"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void onSubmitSelfie(file);
                }}
              />
            </label>

            <label className="fg-btn flex min-h-[46px] cursor-pointer items-center justify-center gap-2 !text-[13.5px]">
              <Upload size={15} aria-hidden="true" />
              Choose Existing Photo
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void onSubmitSelfie(file);
                }}
              />
            </label>

            {error && (
              <div
                role="alert"
                className="rounded-xl px-3.5 py-2 text-[12.5px] font-semibold text-rose-800"
                style={{ background: '#fff1f2' }}
              >
                {error}
              </div>
            )}

            <p className="m-0 text-center text-[12px]" style={{ color: 'var(--muted)' }}>
              Your selfie is used only for this search and is never saved to the album.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
