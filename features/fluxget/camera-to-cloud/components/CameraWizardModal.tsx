import { useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Laptop,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { StudioEvent, StudioSession } from '../../shared/types/studio.ts';
import {
  CAMERA_REGISTRY,
  type CameraBrand,
  type CameraModelSpec,
} from '../data/cameraRegistry.ts';
import { c2cService, type C2cCameraProfile, type LocalBridgeStatus } from '../services/c2cService.ts';

interface CameraWizardModalProps {
  session: StudioSession;
  events: StudioEvent[];
  localBridge: LocalBridgeStatus | null;
  initialModel?: CameraModelSpec | null;
  onClose: () => void;
  onCreated: () => Promise<void>;
}

const STEP_LABELS = ['Camera', 'Event', 'Computer', 'Instructions', 'Ready'];
const BRANDS: CameraBrand[] = ['Canon', 'Sony', 'Nikon', 'Fujifilm'];

export function CameraWizardModal({ session, events, localBridge, initialModel, onClose, onCreated }: CameraWizardModalProps) {
  const shouldReduceMotion = useReducedMotion();
  const [step, setStep] = useState(initialModel ? 2 : 1);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);
  const [brand, setBrand] = useState<CameraBrand>(initialModel?.brand ?? 'Canon');
  const [query, setQuery] = useState('');
  const [selectedModel, setSelectedModel] = useState<CameraModelSpec | null>(initialModel ?? null);
  const [eventId, setEventId] = useState(events[0]?.id ?? '');
  const [subEventLabel, setSubEventLabel] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [createdCamera, setCreatedCamera] = useState<C2cCameraProfile | null>(null);
  const [oneTimePassword, setOneTimePassword] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ status: string; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();
    return CAMERA_REGISTRY.filter((m) => {
      if (!q) return m.brand === brand;
      return `${m.brand} ${m.modelName}`.toLowerCase().includes(q);
    });
  }, [brand, query]);

  const selectedEvent = events.find((e) => e.id === eventId) ?? null;

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Ignore clipboard rejection.
    }
  };

  const handleConnectComputer = async () => {
    setPairingBusy(true);
    setError(null);
    try {
      const issued = await c2cService.createPairingCode(session, 'Studio Computer');
      setPairingCode(issued.pairing_code);
      if (localBridge) {
        const res = await c2cService.pairLocalBridge(issued.pairing_code, window.location.origin);
        if (!res.ok) {
          setError('Open FLUXGET Camera Bridge on your computer and try again.');
        }
      } else {
        setError('Open FLUXGET Camera Bridge on your computer to finish connecting.');
      }
    } catch {
      setError('Could not connect your computer right now. Please try again.');
    } finally {
      setPairingBusy(false);
    }
  };

  const handlePrepareCamera = async () => {
    if (!selectedModel || !eventId) return;
    if (createdCamera) {
      setStep(4);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await c2cService.createCamera(session, {
        model_id: selectedModel.id,
        event_id: eventId,
        bridge_id: localBridge?.bridgeId ?? null,
        sub_event_label: subEventLabel.trim() || null,
        destination_gallery: 'Main Gallery',
        display_name: `${selectedModel.brand} ${selectedModel.modelName}`,
        ftp_port: localBridge?.ftpPort ?? 2121,
      });
      setCreatedCamera(res.camera);
      setOneTimePassword(res.ftp_password);
      await onCreated();
      setStep(4);
    } catch {
      setError('Could not prepare camera connection. Please check your selected event.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunTest = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await c2cService.testLocalConnection();
      setTestResult(res);
    } finally {
      setBusy(false);
    }
  };

  const isTestPassing = testResult && (testResult.status === 'connected' || testResult.status === 'waiting');
  const lanIp = localBridge?.lanIp ?? 'Waiting for Camera Bridge';
  const ftpPort = String(createdCamera?.ftp_port ?? localBridge?.ftpPort ?? 2121);

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-3 backdrop-blur-sm sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Connect Camera"
    >
      <div className="fg-studio-card grid max-h-[92vh] w-full max-w-2xl gap-5 overflow-y-auto bg-white p-5 sm:p-7">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="!m-0 text-xl font-extrabold tracking-tight" style={{ color: 'var(--maroon)' }}>
              Connect Camera
            </h2>
            <p className="mt-0.5 mb-0 text-[13px]" style={{ color: 'var(--muted)' }}>
              Step {step} of 5 — {STEP_LABELS[step - 1]}
            </p>
          </div>
          <button type="button" onClick={onClose} className="fg-btn !p-2" aria-label="Close">
            <X size={16} />
          </button>
        </div>

        {/* Desktop horizontal stepper + Mobile compact progress */}
        <div className="hidden items-center gap-2 sm:flex">
          {STEP_LABELS.map((label, idx) => {
            const num = idx + 1;
            const done = num < step;
            const active = num === step;
            return (
              <div key={label} className="flex flex-1 items-center gap-2">
                <div
                  className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[12px] font-bold transition ${
                    done || active ? 'bg-[var(--maroon)] text-white' : 'bg-[var(--blush)] text-[var(--muted)]'
                  }`}
                >
                  {done ? <Check size={13} /> : num}
                </div>
                <span
                  className={`truncate text-[12px] font-semibold ${
                    active ? 'text-[var(--maroon)]' : 'text-[var(--muted)]'
                  }`}
                >
                  {label}
                </span>
                {idx < STEP_LABELS.length - 1 && <div className="h-px flex-1 bg-[var(--line)]" />}
              </div>
            );
          })}
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--blush)] sm:hidden">
          <motion.div
            className="h-full rounded-full bg-[var(--maroon)]"
            animate={{ width: `${(step / 5) * 100}%` }}
            transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.25, ease: 'easeOut' }}
          />
        </div>

        {error && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-950">
            {error}
          </div>
        )}

        {/* Step 1: Choose Camera */}
        {step === 1 && (
          <div className="grid gap-4">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {BRANDS.map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => {
                    setBrand(b);
                    setSelectedModel(null);
                  }}
                  className={`rounded-2xl border-2 px-3 py-3 text-center text-[14px] font-bold transition ${
                    brand === b
                      ? 'border-[var(--maroon)] bg-[var(--blush)] text-[var(--maroon)]'
                      : 'border-[var(--line)] bg-white hover:border-[var(--maroon)]'
                  }`}
                >
                  {b}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search size={15} className="pointer-events-none absolute top-3.5 left-3.5 text-[var(--muted)]" />
              <input
                className="fg-studio-input w-full !pl-10 text-[13.5px]"
                placeholder={`Search ${brand} model...`}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            <div className="grid max-h-52 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
              {filteredModels.map((m) => {
                const active = selectedModel?.id === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setSelectedModel(m);
                      setBrand(m.brand);
                    }}
                    className={`flex items-center justify-between rounded-xl border-2 px-3.5 py-2.5 text-left transition ${
                      active
                        ? 'border-[var(--maroon)] bg-[var(--blush)]'
                        : 'border-[var(--line)] bg-white hover:border-[var(--maroon)]'
                    }`}
                  >
                    <div>
                      <div className="text-[13.5px] font-bold" style={{ color: 'var(--maroon)' }}>
                        {m.brand} {m.modelName}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                        {m.supportedFormats.join(' · ')}
                      </div>
                    </div>
                    {active && <Check size={15} style={{ color: 'var(--maroon)' }} />}
                  </button>
                );
              })}
            </div>

            {selectedModel &&
              (selectedModel.requiredAccessories.length > 0 || selectedModel.firmwareRequirement) && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 text-[12.5px] text-amber-950">
                  <div className="flex items-center gap-1.5 font-bold">
                    <AlertTriangle size={14} />
                    <span>Camera Requirement</span>
                  </div>
                  {selectedModel.requiredAccessories.length > 0 && (
                    <p className="mt-1 mb-0">Required: {selectedModel.requiredAccessories.join(', ')}</p>
                  )}
                  {selectedModel.firmwareRequirement && (
                    <p className="mt-1 mb-0">Firmware: {selectedModel.firmwareRequirement}</p>
                  )}
                </div>
              )}
          </div>
        )}

        {/* Step 2: Choose Event */}
        {step === 2 && (
          <div className="grid gap-3.5">
            {events.length === 0 ? (
              <div className="grid place-items-center gap-3 rounded-2xl border p-6 text-center" style={{ borderColor: 'var(--line)', background: 'var(--blush)' }}>
                <div className="text-[14px] font-bold" style={{ color: 'var(--maroon)' }}>
                  No events in your studio yet
                </div>
                <p className="m-0 text-[13px]" style={{ color: 'var(--muted)' }}>
                  Create an event first so FLUXGET knows which gallery to deliver your camera photos into.
                </p>
                <Link to="/studio" onClick={onClose} className="fg-btn pri !px-5 !py-2.5 !text-[13px]">
                  Create Event in Studio
                </Link>
              </div>
            ) : (
              <>
                <p className="m-0 text-[13.5px]" style={{ color: 'var(--muted)' }}>
                  Pick the event gallery where your photos will appear.
                </p>
                <div className="grid max-h-60 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2">
                  {events.map((ev) => {
                    const active = ev.id === eventId;
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => setEventId(ev.id)}
                        className={`flex items-center gap-3 rounded-2xl border-2 p-2.5 text-left transition ${
                          active
                            ? 'border-[var(--maroon)] bg-[var(--blush)]'
                            : 'border-[var(--line)] bg-white hover:border-[var(--maroon)]'
                        }`}
                      >
                        <div className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-xl bg-[var(--blush)]">
                          {ev.cover_thumbnail_url ? (
                            <img src={ev.cover_thumbnail_url} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <Calendar size={20} style={{ color: 'var(--maroon)' }} />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13.5px] font-bold" style={{ color: 'var(--maroon)' }}>
                            {ev.name}
                          </div>
                          <div className="text-[11.5px]" style={{ color: 'var(--muted)' }}>
                            {ev.event_date} · {ev.photo_count} photos
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                <label className="grid gap-1 text-[12.5px] font-semibold">
                  <span style={{ color: 'var(--muted)' }}>Sub-event (optional)</span>
                  <input
                    className="fg-studio-input text-[13px]"
                    placeholder="e.g. Ceremony, Reception"
                    value={subEventLabel}
                    onChange={(e) => setSubEventLabel(e.target.value)}
                  />
                </label>
              </>
            )}
          </div>
        )}

        {/* Step 3: Connect Computer */}
        {step === 3 && (
          <div className="grid gap-4">
            <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--line)', background: 'var(--blush)' }}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white" style={{ color: 'var(--maroon)' }}>
                    <Laptop size={20} />
                  </div>
                  <div>
                    <div className="text-[14px] font-bold" style={{ color: 'var(--maroon)' }}>
                      {localBridge?.paired
                        ? 'Your computer is connected'
                        : localBridge
                          ? 'Camera Bridge is ready to connect'
                          : 'Open FLUXGET Camera Bridge on your computer'}
                    </div>
                    <p className="mt-0.5 mb-0 text-[12.5px]" style={{ color: 'var(--muted)' }}>
                      Your computer helps your camera send photos to FLUXGET.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={pairingBusy}
                  onClick={() => void handleConnectComputer()}
                  className="fg-btn pri !px-4 !py-2 !text-[13px]"
                >
                  {pairingBusy ? 'Connecting...' : localBridge?.paired ? 'Reconnect' : 'Connect'}
                </button>
              </div>

              {!localBridge && (
                <div className="mt-3 rounded-xl bg-white px-3.5 py-2.5 text-[12px]" style={{ color: 'var(--muted)' }}>
                  Start the companion app on your laptop: <code className="font-mono font-semibold text-[var(--ink)]">cd apps/camera-bridge &amp;&amp; npm start</code>
                </div>
              )}
              {pairingCode && !localBridge && (
                <div className="mt-2 text-[12px]" style={{ color: 'var(--maroon)' }}>
                  Pairing code: <strong className="font-mono">{pairingCode}</strong>
                </div>
              )}
            </div>

            <div className="rounded-2xl border" style={{ borderColor: 'var(--line)' }}>
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-3 text-left text-[13px] font-semibold"
                style={{ color: 'var(--muted)' }}
              >
                <span>Advanced connection settings</span>
                <ChevronDown size={15} className={`transition-transform ${showAdvanced ? 'rotate-180' : ''}`} />
              </button>
              {showAdvanced && (
                <div className="grid gap-2 border-t px-4 py-3 text-[12.5px] sm:grid-cols-3" style={{ borderColor: 'var(--line)' }}>
                  <div>
                    <div className="text-[11px]" style={{ color: 'var(--muted)' }}>Local Network IP</div>
                    <div className="font-mono font-semibold">{lanIp}</div>
                  </div>
                  <div>
                    <div className="text-[11px]" style={{ color: 'var(--muted)' }}>Port</div>
                    <div className="font-mono font-semibold">{ftpPort}</div>
                  </div>
                  <div>
                    <div className="text-[11px]" style={{ color: 'var(--muted)' }}>Passive Ports</div>
                    <div className="font-mono font-semibold">{localBridge?.passivePortRange ?? '50000-50050'}</div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Step 4: Follow Camera Instructions */}
        {step === 4 && selectedModel && createdCamera && (
          <div className="grid gap-4">
            <div className="flex items-center justify-center gap-2 rounded-2xl border py-3 text-[12px] font-semibold" style={{ borderColor: 'var(--line)', background: 'var(--blush)', color: 'var(--maroon)' }}>
              <span className="flex items-center gap-1"><Camera size={14} /> {selectedModel.modelName}</span>
              <ArrowRight size={13} />
              <span className="flex items-center gap-1"><Laptop size={14} /> Computer</span>
              <ArrowRight size={13} />
              <span className="flex items-center gap-1"><Sparkles size={14} /> {selectedEvent?.name ?? 'Event'}</span>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              {[
                ['Server Address', lanIp],
                ['Port', ftpPort],
                ['Username', createdCamera.ftp_username],
                ['Password', oneTimePassword ?? 'Shown once at creation'],
              ].map(([label, val]) => (
                <div key={label} className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2" style={{ borderColor: 'var(--line)' }}>
                  <div className="min-w-0">
                    <div className="text-[11px]" style={{ color: 'var(--muted)' }}>{label}</div>
                    <div className="truncate font-mono text-[12.5px] font-semibold">{val}</div>
                  </div>
                  <button type="button" onClick={() => void copyText(label, val)} className="fg-btn shrink-0 !p-2" aria-label={`Copy ${label}`}>
                    {copiedKey === label ? <Check size={13} /> : <Copy size={13} />}
                  </button>
                </div>
              ))}
            </div>

            <ol className="m-0 grid gap-2 pl-5 text-[13px]">
              {selectedModel.setupSteps.slice(0, 5).map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </div>
        )}

        {/* Step 5: You're Ready (Real Test Required) */}
        {step === 5 && (
          <div className="grid place-items-center gap-4 py-3 text-center">
            {isTestPassing ? (
              <>
                <div className="grid h-14 w-14 place-items-center rounded-full bg-emerald-50 text-emerald-700">
                  <CheckCircle2 size={30} />
                </div>
                <div>
                  <h3 className="!m-0 text-xl font-extrabold" style={{ color: 'var(--maroon)' }}>
                    Your camera is connected!
                  </h3>
                  <p className="mx-auto mt-1.5 mb-0 max-w-md text-[13.5px]" style={{ color: 'var(--muted)' }}>
                    Take a photo. FLUXGET will receive it and deliver it to <strong>{selectedEvent?.name}</strong> automatically.
                  </p>
                </div>
              </>
            ) : (
              <>
                <div className="grid h-14 w-14 place-items-center rounded-full bg-[var(--blush)]" style={{ color: 'var(--maroon)' }}>
                  <Camera size={28} />
                </div>
                <div>
                  <h3 className="!m-0 text-lg font-extrabold" style={{ color: 'var(--maroon)' }}>
                    {testResult ? 'Fix Connection' : 'Verify your connection'}
                  </h3>
                  <p className="mx-auto mt-1 mb-0 max-w-md text-[13px]" style={{ color: 'var(--muted)' }}>
                    {testResult
                      ? 'Open FLUXGET Camera Bridge on your computer and make sure both devices share the same Wi-Fi.'
                      : 'Run a quick check to confirm your computer is ready to receive photos from your camera.'}
                  </p>
                </div>
                <button type="button" disabled={busy} onClick={() => void handleRunTest()} className="fg-btn pri flex items-center gap-2">
                  <RefreshCw size={14} className={busy ? 'animate-spin' : ''} />
                  {busy ? 'Checking...' : testResult ? 'Try Again' : 'Test Connection'}
                </button>
              </>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="flex items-center justify-between border-t pt-4" style={{ borderColor: 'var(--line)' }}>
          <button
            type="button"
            disabled={step === 1}
            onClick={() => setStep((s) => Math.max(1, s - 1))}
            className="fg-btn flex items-center gap-1"
          >
            <ChevronLeft size={14} /> Back
          </button>

          {step === 1 && (
            <button type="button" disabled={!selectedModel} onClick={() => setStep(2)} className="fg-btn pri flex items-center gap-1">
              Choose Event <ChevronRight size={14} />
            </button>
          )}
          {step === 2 && (
            <button type="button" disabled={!eventId} onClick={() => setStep(3)} className="fg-btn pri flex items-center gap-1">
              Next <ChevronRight size={14} />
            </button>
          )}
          {step === 3 && (
            <button type="button" disabled={busy} onClick={() => void handlePrepareCamera()} className="fg-btn pri flex items-center gap-1">
              {busy ? 'Preparing...' : 'Continue'} <ChevronRight size={14} />
            </button>
          )}
          {step === 4 && (
            <button
              type="button"
              onClick={() => {
                setStep(5);
                void handleRunTest();
              }}
              className="fg-btn pri flex items-center gap-1"
            >
              Verify Connection <ChevronRight size={14} />
            </button>
          )}
          {step === 5 && (
            <button type="button" disabled={!isTestPassing} onClick={onClose} className="fg-btn pri">
              Open Live Dashboard
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
