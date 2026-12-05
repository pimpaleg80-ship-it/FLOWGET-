import { useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Laptop,
  RefreshCw,
  Search,
  Wifi,
} from 'lucide-react';
import type { StudioEvent, StudioSession } from '../../shared/types/studio.ts';
import {
  CAMERA_REGISTRY,
  type CameraBrand,
  type CameraModelSpec,
} from '../data/cameraRegistry.ts';
import {
  c2cService,
  type C2cCameraProfile,
  type C2cTransferJob,
  type LocalBridgeStatus,
} from '../services/c2cService.ts';

interface CameraSetupFlowProps {
  session: StudioSession;
  events: StudioEvent[];
  localBridge: LocalBridgeStatus | null;
  transfers: C2cTransferJob[];
  initialModel: CameraModelSpec | null;
  onRefresh: () => Promise<void>;
  onComplete: () => void;
}

const STEPS = [
  { num: 1, code: '01', title: 'Select Camera' },
  { num: 2, code: '02', title: 'Connect' },
  { num: 3, code: '03', title: 'Pair' },
  { num: 4, code: '04', title: 'Choose Event' },
  { num: 5, code: '05', title: 'Test Transfer' },
] as const;

const BRANDS: CameraBrand[] = ['Canon', 'Sony', 'Nikon', 'Fujifilm'];

export function CameraSetupFlow({
  session,
  events,
  localBridge,
  transfers,
  initialModel,
  onRefresh,
  onComplete,
}: CameraSetupFlowProps) {
  const shouldReduceMotion = useReducedMotion();
  const [step, setStep] = useState<number>(initialModel ? 2 : 1);
  const [brand, setBrand] = useState<CameraBrand>(initialModel?.brand ?? 'Canon');
  const [query, setQuery] = useState('');
  const [selectedModel, setSelectedModel] = useState<CameraModelSpec | null>(initialModel);
  const [eventId, setEventId] = useState<string>(events[0]?.id ?? '');
  const [subEventLabel, setSubEventLabel] = useState('');

  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [createdCamera, setCreatedCamera] = useState<C2cCameraProfile | null>(null);
  const [oneTimePassword, setOneTimePassword] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ status: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();
    return CAMERA_REGISTRY.filter((m) => (!q ? m.brand === brand : `${m.brand} ${m.modelName}`.toLowerCase().includes(q)));
  }, [brand, query]);

  const selectedEvent = events.find((e) => e.id === eventId) ?? null;

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // Ignore clipboard rejection.
    }
  };

  const handlePairBridge = async () => {
    setBusy(true);
    setError(null);
    try {
      const issued = await c2cService.createPairingCode(session, 'Studio Bridge');
      setPairingCode(issued.pairing_code);
      if (localBridge) {
        const res = await c2cService.pairLocalBridge(issued.pairing_code, window.location.origin);
        if (!res.ok) {
          setError('Start FLUXGET Camera Bridge on your computer and try again.');
        } else {
          await onRefresh();
        }
      } else {
        setError('Start FLUXGET Camera Bridge on your computer to finish pairing.');
      }
    } catch {
      setError('Could not generate a pairing code. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleAssignEventAndPrepare = async () => {
    if (!selectedModel || !eventId) return;
    setBusy(true);
    setError(null);
    try {
      if (createdCamera) {
        await c2cService.updateCamera(session, createdCamera.id, {
          event_id: eventId,
          sub_event_label: subEventLabel.trim() || null,
        });
      } else {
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
      }
      await onRefresh();
      setStep(5);
    } catch {
      setError('Could not save the destination event. Please check your selection.');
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
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const cameraTransfers = createdCamera
    ? transfers.filter((t) => t.camera_profile_id === createdCamera.id)
    : [];
  const deliveredTransfer = cameraTransfers.find((t) => t.status === 'completed');
  const failedTransfer = cameraTransfers.find((t) => t.status === 'failed');

  const slideMotion = shouldReduceMotion
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0.15 } }
    : {
        initial: { opacity: 0, x: 14 },
        animate: { opacity: 1, x: 0 },
        exit: { opacity: 0, x: -14 },
        transition: { duration: 0.25, ease: 'easeOut' as const },
      };

  return (
    <div className="grid gap-6">
      {/* Refined Stepper */}
      <nav aria-label="Camera setup steps" className="grid gap-2 sm:flex sm:items-center sm:gap-3">
        {STEPS.map((s, idx) => {
          const done = s.num < step || (s.num === 5 && Boolean(deliveredTransfer));
          const active = s.num === step;
          const canJump = s.num < step || (s.num === 2 && Boolean(selectedModel));
          return (
            <div key={s.num} className="flex items-center gap-2 sm:flex-1">
              <button
                type="button"
                disabled={!canJump && !active}
                onClick={() => canJump && setStep(s.num)}
                className="flex items-center gap-2 !border-0 !bg-transparent !p-0 text-left disabled:!opacity-100"
              >
                <span
                  className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-bold transition-colors"
                  style={{
                    background: done ? 'var(--success-bg)' : active ? 'var(--maroon)' : 'var(--surface)',
                    color: done ? 'var(--success)' : active ? '#ffffff' : 'var(--muted)',
                  }}
                >
                  {done ? <Check size={12} aria-hidden="true" /> : s.code}
                </span>
                <span
                  className={`text-[13px] ${active ? 'font-bold' : 'font-medium'}`}
                  style={{ color: active ? 'var(--text)' : 'var(--muted)' }}
                >
                  {s.title}
                </span>
              </button>
              {idx < STEPS.length - 1 && (
                <div className="hidden h-px flex-1 sm:block" style={{ background: 'var(--line)' }} />
              )}
            </div>
          );
        })}
      </nav>

      {error && (
        <div role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-[13.5px] font-medium text-rose-800">
          {error}
        </div>
      )}

      <AnimatePresence mode="wait">
        {/* 01 — Select Camera */}
        {step === 1 && (
          <motion.div key="step-1" {...slideMotion} className="grid gap-5">
            <div>
              <h2 className="!m-0 text-[21px] font-semibold" style={{ color: 'var(--text)' }}>
                01 — Select Camera
              </h2>
              <p className="mt-1 mb-0 text-[14px]" style={{ color: 'var(--muted)' }}>
                Choose your camera manufacturer and model to load its connection settings.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {BRANDS.map((b) => {
                const active = brand === b;
                return (
                  <button
                    key={b}
                    type="button"
                    onClick={() => {
                      setBrand(b);
                      setSelectedModel(null);
                    }}
                    className={`fg-btn !px-4 !py-2 !text-[13.5px] ${active ? 'pri' : ''}`}
                  >
                    {b}
                  </button>
                );
              })}
            </div>

            <div className="relative">
              <Search size={15} className="pointer-events-none absolute top-3 left-3.5" style={{ color: 'var(--muted)' }} />
              <input
                className="fg-studio-input !pl-10"
                placeholder={`Search ${brand} model…`}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            <div className="grid max-h-64 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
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
                    className="!justify-between !rounded-xl !px-3.5 !py-3 text-left transition-colors"
                    style={{
                      background: active ? 'rgba(121, 13, 50, 0.07)' : 'var(--bg-2)',
                      border: active ? '1px solid var(--maroon)' : '1px solid transparent',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[14px] font-semibold" style={{ color: active ? 'var(--maroon)' : 'var(--text)' }}>
                        {m.brand} {m.modelName}
                      </div>
                      <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
                        {m.supportedFormats.join(' · ')}
                      </div>
                    </div>
                    {active && <Check size={15} style={{ color: 'var(--maroon)' }} />}
                  </button>
                );
              })}
            </div>

            {selectedModel && (selectedModel.requiredAccessories.length > 0 || selectedModel.firmwareRequirement) && (
              <div className="rounded-xl px-4 py-3 text-[13px]" style={{ background: 'var(--bg-2)', color: 'var(--text)' }}>
                <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--maroon)' }}>
                  <AlertTriangle size={14} aria-hidden="true" />
                  <span>Compatibility requirement</span>
                </div>
                {selectedModel.requiredAccessories.length > 0 && (
                  <p className="mt-1 mb-0">{selectedModel.requiredAccessories.join(', ')}</p>
                )}
                {selectedModel.firmwareRequirement && (
                  <p className="mt-1 mb-0">{selectedModel.firmwareRequirement}</p>
                )}
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                disabled={!selectedModel}
                onClick={() => setStep(2)}
                className="fg-btn pri w-full !px-5 !py-2.5 !text-[14px] sm:w-auto"
              >
                Continue to Connect <ChevronRight size={15} aria-hidden="true" />
              </button>
            </div>
          </motion.div>
        )}

        {/* 02 — Connect */}
        {step === 2 && (
          <motion.div key="step-2" {...slideMotion} className="grid gap-5">
            <div>
              <h2 className="!m-0 text-[21px] font-semibold" style={{ color: 'var(--text)' }}>
                02 — Connect
              </h2>
              <p className="mt-1 mb-0 text-[14px]" style={{ color: 'var(--muted)' }}>
                Prepare FLUXGET Camera Bridge on your computer and connect your camera to the same Wi-Fi or LAN.
              </p>
            </div>

            <div className="grid gap-3 rounded-xl p-5" style={{ background: 'var(--bg-2)' }}>
              <div className="flex items-start gap-3">
                <span
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white"
                  style={{ color: localBridge ? 'var(--success)' : 'var(--maroon)' }}
                >
                  <Laptop size={19} aria-hidden="true" />
                </span>
                <div>
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ background: localBridge ? 'var(--success)' : '#b45309' }}
                      aria-hidden="true"
                    />
                    <span className="text-[15px] font-semibold" style={{ color: 'var(--text)' }}>
                      {localBridge
                        ? localBridge.paired
                          ? 'Camera Bridge is running and paired'
                          : 'Camera Bridge is running'
                        : 'Bridge not running'}
                    </span>
                  </div>
                  <p className="mt-1 mb-0 text-[13.5px]" style={{ color: 'var(--muted)' }}>
                    {localBridge
                      ? `Listening on your local network (${localBridge.lanIp}). Continue to pairing.`
                      : 'Start FLUXGET Camera Bridge on your computer to continue.'}
                  </p>
                </div>
              </div>

              {!localBridge && (
                <div className="rounded-lg bg-white px-3.5 py-2.5 text-[12.5px]" style={{ color: 'var(--muted)' }}>
                  Run on your computer: <code className="font-mono font-semibold text-[#241b1e]">cd apps/camera-bridge &amp;&amp; npm start</code>
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void onRefresh()}
                  className="fg-btn !bg-white !px-3.5 !py-2 !text-[13px]"
                >
                  <RefreshCw size={13} aria-hidden="true" />
                  Check Bridge Status
                </button>
              </div>
            </div>

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-between">
              <button type="button" onClick={() => setStep(1)} className="fg-btn !px-4 !py-2.5">
                <ChevronLeft size={15} aria-hidden="true" /> Back
              </button>
              <button
                type="button"
                onClick={() => setStep(3)}
                className="fg-btn pri w-full !px-5 !py-2.5 !text-[14px] sm:w-auto"
              >
                Continue to Pair <ChevronRight size={15} aria-hidden="true" />
              </button>
            </div>
          </motion.div>
        )}

        {/* 03 — Pair */}
        {step === 3 && (
          <motion.div key="step-3" {...slideMotion} className="grid gap-5">
            <div>
              <h2 className="!m-0 text-[21px] font-semibold" style={{ color: 'var(--text)' }}>
                03 — Pair
              </h2>
              <p className="mt-1 mb-0 text-[14px]" style={{ color: 'var(--muted)' }}>
                Pair your computer with FLUXGET so incoming camera photos route securely to your account.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl p-5" style={{ background: 'var(--bg-2)' }}>
              <div className="flex items-start gap-3">
                <span
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white"
                  style={{ color: localBridge?.paired ? 'var(--success)' : 'var(--maroon)' }}
                >
                  <Wifi size={18} aria-hidden="true" />
                </span>
                <div>
                  <div className="text-[15px] font-semibold" style={{ color: 'var(--text)' }}>
                    {localBridge?.paired ? 'Computer paired with FLUXGET' : 'Pair FLUXGET Camera Bridge'}
                  </div>
                  <p className="mt-0.5 mb-0 text-[13px]" style={{ color: 'var(--muted)' }}>
                    {localBridge?.paired
                      ? 'Your bridge has an active device credential.'
                      : 'Click Pair Bridge to authorize this computer.'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handlePairBridge()}
                className="fg-btn pri !px-4 !py-2 !text-[13.5px]"
              >
                {busy ? 'Pairing…' : localBridge?.paired ? 'Re-pair Bridge' : 'Pair Bridge'}
              </button>
            </div>

            {pairingCode && !localBridge?.paired && (
              <div className="rounded-xl px-4 py-3 text-[13px]" style={{ background: 'var(--bg-2)' }}>
                Pairing code: <strong className="font-mono">{pairingCode}</strong> · CLI:{' '}
                <code className="font-mono">node src/index.ts --pair {pairingCode}</code>
              </div>
            )}

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-between">
              <button type="button" onClick={() => setStep(2)} className="fg-btn !px-4 !py-2.5">
                <ChevronLeft size={15} aria-hidden="true" /> Back
              </button>
              <button
                type="button"
                onClick={() => setStep(4)}
                className="fg-btn pri w-full !px-5 !py-2.5 !text-[14px] sm:w-auto"
              >
                Choose Destination Event <ChevronRight size={15} aria-hidden="true" />
              </button>
            </div>
          </motion.div>
        )}

        {/* 04 — Choose Event */}
        {step === 4 && (
          <motion.div key="step-4" {...slideMotion} className="grid gap-5">
            <div>
              <h2 className="!m-0 text-[21px] font-semibold" style={{ color: 'var(--text)' }}>
                04 — Choose Event
              </h2>
              <p className="mt-1 mb-0 text-[14px]" style={{ color: 'var(--muted)' }}>
                Select the FLUXGET event gallery that will receive photographs from your camera.
              </p>
            </div>

            {events.length === 0 ? (
              <div className="grid place-items-center gap-3 rounded-xl p-6 text-center" style={{ background: 'var(--bg-2)' }}>
                <div className="text-[15px] font-semibold">No events created yet</div>
                <p className="m-0 text-[13.5px]" style={{ color: 'var(--muted)' }}>
                  Create an event in Albums first so FLUXGET knows where to deliver your photos.
                </p>
                <Link to="/studio" className="fg-btn pri !px-5 !py-2.5">
                  Create Event in Albums
                </Link>
              </div>
            ) : (
              <>
                <div className="grid max-h-60 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                  {events.map((ev) => {
                    const active = ev.id === eventId;
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => setEventId(ev.id)}
                        className="!items-center !justify-start gap-3 !rounded-xl !p-3 text-left transition-colors"
                        style={{
                          background: active ? 'rgba(121, 13, 50, 0.07)' : 'var(--bg-2)',
                          border: active ? '1px solid var(--maroon)' : '1px solid transparent',
                        }}
                      >
                        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-white" style={{ color: 'var(--maroon)' }}>
                          <Calendar size={17} aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[14px] font-semibold" style={{ color: active ? 'var(--maroon)' : 'var(--text)' }}>
                            {ev.name}
                          </div>
                          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
                            {ev.event_date} · {ev.status === 'published' ? 'active' : ev.status}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                <label className="grid gap-1 text-[13px] font-medium" style={{ color: 'var(--muted)' }}>
                  <span>Sub-event label (optional)</span>
                  <input
                    className="fg-studio-input"
                    placeholder="e.g. Ceremony, Reception"
                    value={subEventLabel}
                    onChange={(e) => setSubEventLabel(e.target.value)}
                  />
                </label>

                {selectedEvent && (
                  <p className="m-0 text-[13.5px] font-medium" style={{ color: 'var(--success)' }}>
                    Photos will be delivered to {selectedEvent.name}.
                  </p>
                )}
              </>
            )}

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-between">
              <button type="button" onClick={() => setStep(3)} className="fg-btn !px-4 !py-2.5">
                <ChevronLeft size={15} aria-hidden="true" /> Back
              </button>
              <button
                type="button"
                disabled={!eventId || busy}
                onClick={() => void handleAssignEventAndPrepare()}
                className="fg-btn pri w-full !px-5 !py-2.5 !text-[14px] sm:w-auto"
              >
                {busy ? 'Saving…' : 'Save & Test Transfer'} <ChevronRight size={15} aria-hidden="true" />
              </button>
            </div>
          </motion.div>
        )}

        {/* 05 — Test Transfer */}
        {step === 5 && selectedModel && createdCamera && (
          <motion.div key="step-5" {...slideMotion} className="grid gap-5">
            <div>
              <h2 className="!m-0 text-[21px] font-semibold" style={{ color: 'var(--text)' }}>
                05 — Test Transfer
              </h2>
              <p className="mt-1 mb-0 text-[14px]" style={{ color: 'var(--muted)' }}>
                Enter these credentials in your {selectedModel.brand} {selectedModel.modelName} FTP settings and take a test shot.
              </p>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              {[
                ['Server Address', localBridge?.lanIp ?? 'Start Bridge to detect'],
                ['Port', String(createdCamera.ftp_port)],
                ['Username', createdCamera.ftp_username],
                ['Password', oneTimePassword ?? 'Shown once at creation'],
              ].map(([label, val]) => (
                <div
                  key={label}
                  className="flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5"
                  style={{ background: 'var(--bg-2)' }}
                >
                  <div className="min-w-0">
                    <div className="text-[11px]" style={{ color: 'var(--muted)' }}>{label}</div>
                    <div className="truncate font-mono text-[13px] font-semibold">{val}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText(label, val)}
                    className="fg-btn !bg-white !p-2"
                    aria-label={`Copy ${label}`}
                  >
                    {copiedKey === label ? <Check size={13} /> : <Copy size={13} />}
                  </button>
                </div>
              ))}
            </div>

            {deliveredTransfer ? (
              <motion.div
                initial={{ opacity: 0, scale: 0.97 }}
                animate={{ opacity: 1, scale: 1 }}
                className="flex items-start gap-3 rounded-xl p-4"
                style={{ background: 'var(--success-bg)', color: 'var(--success)' }}
              >
                <CheckCircle2 size={20} className="mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <div className="text-[15px] font-bold">Your camera is ready.</div>
                  <p className="mt-0.5 mb-0 text-[13.5px]">
                    Your test photograph ({deliveredTransfer.original_filename}) was successfully delivered to your event gallery.
                  </p>
                </div>
              </motion.div>
            ) : failedTransfer ? (
              <div className="rounded-xl bg-rose-50 p-4 text-[13.5px] text-rose-800">
                <div className="font-semibold">Test transfer failed</div>
                <p className="mt-0.5 mb-0">This photo couldn&apos;t be uploaded. Check your connection and retry.</p>
              </div>
            ) : (
              <div className="rounded-xl p-4" style={{ background: 'var(--bg-2)' }}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-[14px] font-semibold">
                      <Camera size={15} style={{ color: 'var(--maroon)' }} aria-hidden="true" />
                      <span>
                        {testResult
                          ? testResult.status === 'waiting'
                            ? 'Bridge ready — take a test shot on your camera'
                            : testResult.message
                          : 'Ready to verify connection'}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRunTest()}
                    className="fg-btn !bg-white !px-3.5 !py-2 !text-[13px]"
                  >
                    <RefreshCw size={13} className={busy ? 'animate-spin' : ''} aria-hidden="true" />
                    {busy ? 'Checking…' : 'Check Connection'}
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-between">
              <button type="button" onClick={() => setStep(4)} className="fg-btn !px-4 !py-2.5">
                <ChevronLeft size={15} aria-hidden="true" /> Change Event
              </button>
              <button
                type="button"
                onClick={onComplete}
                className="fg-btn pri w-full !px-5 !py-2.5 !text-[14px] sm:w-auto"
              >
                Open Camera Workspace
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
