import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  BrandingPositionId,
  CoverTemplateId,
  DesignTier,
  GuestAnimId,
  GuestExperienceDesign,
  GuestFontId,
  GuestGalleryLayoutId,
  GuestThemeId,
  HeaderAlignId,
  ImageRadiusId,
  ImageSpacingId,
  StudioEvent,
  StudioMediaItem,
  StudioSession,
} from '../../../shared/types/studio.ts';
import type { StudioEntitlement } from '../../services/billingService.ts';
import {
  BRANDING_POSITIONS,
  canUseTier,
  contrastRatio,
  COVER_TEMPLATES,
  DEFAULT_GUEST_DESIGN,
  GUEST_ANIMS,
  GUEST_FONTS,
  GUEST_LAYOUTS,
  GUEST_THEMES,
  HEADER_ALIGNS,
  IMAGE_RADII,
  IMAGE_SPACINGS,
  resolveUserDesignTier,
  TIER_LABEL,
} from '../../data/guestDesign.ts';
import {
  listEventPhotos,
  publishStudioEvent,
  updateAlbumGuestDesign,
  uploadStudioMedia,
} from '../../services/studioService.ts';
import { toFriendlyErrorMessage } from '../../../shared/utils/errorMessage.ts';
import { GuestExperienceView } from './GuestExperienceView.tsx';
import {
  GALLERY_COLLECTIONS,
  GALLERY_TEMPLATE_REGISTRY,
  GALLERY_TEMPLATE_TIERS,
} from '../../templates/registry.ts';
import type { GalleryCollection } from '../../templates/types/gallery.ts';

type DesignerTab = 'templates' | 'cover' | 'style' | 'animation' | 'gallery' | 'branding';

const LAYOUT_THUMBNAILS: Record<GuestGalleryLayoutId, React.ReactNode> = {
  grid: (
    <div className="grid grid-cols-3 gap-1 p-1.5" aria-hidden="true">
      {Array.from({ length: 6 }).map((_, i) => (
        <span key={i} className="aspect-[3/4] rounded-[3px] bg-[#890D32]/25" />
      ))}
    </div>
  ),
  masonry: (
    <div className="grid grid-cols-3 items-start gap-1 p-1.5" aria-hidden="true">
      <div className="grid gap-1">
        <span className="h-5 rounded-[3px] bg-[#890D32]/25" />
        <span className="h-3.5 rounded-[3px] bg-[#890D32]/20" />
      </div>
      <div className="grid gap-1">
        <span className="h-3.5 rounded-[3px] bg-[#890D32]/20" />
        <span className="h-5 rounded-[3px] bg-[#890D32]/25" />
      </div>
      <div className="grid gap-1">
        <span className="h-4 rounded-[3px] bg-[#890D32]/25" />
        <span className="h-4.5 rounded-[3px] bg-[#890D32]/20" />
      </div>
    </div>
  ),
  editorial: (
    <div className="grid gap-1 p-1.5" aria-hidden="true">
      <div className="grid grid-cols-2 gap-1">
        <span className="h-4 rounded-[3px] bg-[#890D32]/25" />
        <span className="h-4 rounded-[3px] bg-[#890D32]/25" />
      </div>
      <span className="h-4 w-full rounded-[3px] bg-[#890D32]/35" />
    </div>
  ),
  featured: (
    <div className="grid gap-1 p-1.5" aria-hidden="true">
      <span className="h-4.5 w-full rounded-[3px] bg-[#890D32]/35" />
      <div className="grid grid-cols-3 gap-1">
        <span className="h-3.5 rounded-[3px] bg-[#890D32]/20" />
        <span className="h-3.5 rounded-[3px] bg-[#890D32]/20" />
        <span className="h-3.5 rounded-[3px] bg-[#890D32]/20" />
      </div>
    </div>
  ),
};

interface GuestExperienceDesignerProps {
  session: StudioSession;
  event: StudioEvent;
  photos: StudioMediaItem[];
  entitlement: StudioEntitlement | null;
  onSaved: (updatedEvent: StudioEvent) => void;
  onPhotosChanged?: (photos: StudioMediaItem[]) => void;
  onRequestUpgrade?: (requiredTier: DesignTier) => void;
  onClose: () => void;
}

const LockIcon = () => (
  <svg
    className="h-3.5 w-3.5 shrink-0"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.4"
    aria-hidden="true"
  >
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);

const TABS: Array<{ id: DesignerTab; label: string }> = [
  { id: 'templates', label: 'Templates' },
  { id: 'cover', label: 'Cover' },
  { id: 'style', label: 'Style' },
  { id: 'animation', label: 'Animation' },
  { id: 'gallery', label: 'Gallery' },
  { id: 'branding', label: 'Branding' },
];

export const GuestExperienceDesigner: React.FC<GuestExperienceDesignerProps> = ({
  session,
  event,
  photos: initialPhotos,
  entitlement,
  onSaved,
  onPhotosChanged,
  onRequestUpgrade,
  onClose,
}) => {
  const userTier = useMemo(() => resolveUserDesignTier(entitlement), [entitlement]);
  const [design, setDesign] = useState<GuestExperienceDesign>(() => ({
    ...DEFAULT_GUEST_DESIGN,
    ...(event.guest_design ?? {}),
  }));
  const [localPhotos, setLocalPhotos] = useState<StudioMediaItem[] | null>(null);
  const photos = localPhotos ?? initialPhotos;
  const [activeTab, setActiveTab] = useState<DesignerTab>('templates');
  const [templateCollection, setTemplateCollection] = useState<'All' | GalleryCollection>('All');
  const [previewMode, setPreviewMode] = useState<'cover' | 'gallery' | 'expired'>('cover');
  const [previewViewport, setPreviewViewport] = useState<'mobile' | 'desktop'>('mobile');
  const [animKey, setAnimKey] = useState(0);
  const [fullOpen, setFullOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<'cover' | 'logo' | null>(null);
  const [notice, setNotice] = useState<{ text: string; tier?: DesignTier } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState<string | null>(null);

  const phoneWrapRef = useRef<HTMLDivElement | null>(null);
  const [phoneScale, setPhoneScale] = useState(1);

  useEffect(() => {
    if (initialPhotos.length > 0 || event.photo_count === 0) return;
    let active = true;
    void listEventPhotos(session, event.id)
      .then((list) => {
        if (active && list.length > 0) {
          setLocalPhotos(list);
          onPhotosChanged?.(list);
        }
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, [session, event.id, event.photo_count, initialPhotos.length, onPhotosChanged]);

  useEffect(() => {
    if (previewViewport !== 'mobile') return;
    const el = phoneWrapRef.current;
    if (!el) return;
    const updateScale = () => {
      const w = el.clientWidth || 390;
      setPhoneScale(Math.min(1, w / 390));
    };
    updateScale();
    const ro = new ResizeObserver(updateScale);
    ro.observe(el);
    return () => ro.disconnect();
  }, [previewViewport]);

  const imagePhotos = useMemo(
    () => photos.filter((p) => p.media_type === 'image'),
    [photos],
  );

  const resolveRefUrl = (ref: string | null | undefined, size: 'thumb' | 'medium' = 'medium'): string | null => {
    if (!ref) return null;
    if (ref.startsWith('http://') || ref.startsWith('https://') || ref.startsWith('/')) {
      return ref;
    }
    const found = photos.find((p) => p.id === ref);
    if (found) return found.preview_url || found.thumbnail_url;
    return `/api/albums/${event.id}/media/${encodeURIComponent(ref)}/thumbnail?size=${size}`;
  };

  const coverImageUrl =
    resolveRefUrl(design.cover_image_reference, 'medium') ||
    event.cover_thumbnail_url ||
    imagePhotos[0]?.preview_url ||
    imagePhotos[0]?.thumbnail_url ||
    null;

  const logoImageUrl = resolveRefUrl(design.photographer_logo_reference, 'thumb');

  const previewPhotos = useMemo(
    () =>
      imagePhotos.slice(0, 12).map((p) => ({
        id: p.id,
        url: p.preview_url || p.thumbnail_url,
        alt: p.original_filename,
      })),
    [imagePhotos],
  );

  const showLockedNotice = (need: DesignTier, featureName: string) => {
    setNotice({
      text: `${featureName} is included in the ${TIER_LABEL[need]} plan.`,
      tier: need,
    });
  };

  const updateField = <K extends keyof GuestExperienceDesign>(
    key: K,
    value: GuestExperienceDesign[K],
    requiredTier: DesignTier = 'mini',
    featureLabel = 'This option',
  ) => {
    if (!canUseTier(userTier, requiredTier)) {
      showLockedNotice(requiredTier, featureLabel);
      return;
    }
    setNotice(null);
    setErrorMsg(null);
    setDesign((prev) => ({ ...prev, [key]: value }));
  };

  const handleUploadAsset = async (kind: 'cover' | 'logo', file: File | undefined) => {
    if (!file) return;
    const need: DesignTier = kind === 'logo' ? 'premium' : 'mini';
    if (!canUseTier(userTier, need)) {
      showLockedNotice(need, kind === 'logo' ? 'Custom photographer logo' : 'Custom cover photo');
      return;
    }
    setUploadingKind(kind);
    setErrorMsg(null);
    try {
      const prevIds = new Set(photos.map((p) => p.id));
      await uploadStudioMedia(session, event.id, file, () => {});
      const refreshed = await listEventPhotos(session, event.id);
      setLocalPhotos(refreshed);
      onPhotosChanged?.(refreshed);
      const added =
        refreshed.find((p) => !prevIds.has(p.id)) ??
        refreshed.find((p) => p.original_filename === file.name) ??
        refreshed[0];
      if (added) {
        setDesign((prev) => ({
          ...prev,
          [kind === 'cover' ? 'cover_image_reference' : 'photographer_logo_reference']: added.id,
        }));
      }
      setSavedToast(kind === 'cover' ? 'Cover image uploaded' : 'Logo uploaded');
      window.setTimeout(() => setSavedToast(null), 2400);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Upload failed. Please try again.');
    } finally {
      setUploadingKind(null);
    }
  };

  const handleSave = async (andPublish = false) => {
    setSaving(true);
    setErrorMsg(null);
    try {
      let updated = await updateAlbumGuestDesign(session, event.id, design);
      if (andPublish && updated.status === 'draft') {
        await publishStudioEvent(session, event.id);
        updated = { ...updated, status: 'published' };
      }
      onSaved(updated);
      setSavedToast(
        andPublish
          ? 'Gallery design saved & album published!'
          : 'Gallery design saved! Your QR link stays unchanged.',
      );
      window.setTimeout(() => setSavedToast(null), 2800);
    } catch (err) {
      setErrorMsg(toFriendlyErrorMessage(err, 'Failed to save gallery design. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = () => {
    setNotice(null);
    setErrorMsg(null);
    setDesign({ ...DEFAULT_GUEST_DESIGN, ...(event.guest_design ?? {}) });
    setAnimKey((k) => k + 1);
  };

  const handleReset = () => {
    setNotice(null);
    setErrorMsg(null);
    setDesign({ ...DEFAULT_GUEST_DESIGN });
    setAnimKey((k) => k + 1);
  };

  const lowContrast =
    design.theme === 'custom' && contrastRatio(design.background_color, design.text_color) < 4.5;

  const renderTierBadge = (need: DesignTier) => {
    if (canUseTier(userTier, need)) return null;
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#FCEEF2] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#890D32]">
        <LockIcon />
        {TIER_LABEL[need]}
      </span>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#FFF9FB]">
      {/* Top Bar */}
      <header className="sticky top-0 z-40 border-b border-[#F2DCE4] bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-[#F2DCE4] bg-white px-3 py-1.5 text-xs font-bold text-[#890D32] transition hover:bg-[#FCEEF2]"
            >
              &larr; Back to Studio
            </button>
            <span className="hidden h-5 w-px bg-[#F2DCE4] sm:block" />
            <div className="min-w-0 leading-tight">
              <p className="truncate text-sm font-extrabold text-[#890D32]">
                Gallery Design &middot; {event.name}
              </p>
              <p className="hidden items-center gap-1 text-[11px] text-slate-500 sm:flex">
                <LockIcon />
                Changes apply only to this album · QR links stay unchanged
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
            <span className="rounded-full border border-[#F2DCE4] bg-[#FCEEF2] px-3 py-1 text-xs font-bold text-[#890D32]">
              Plan: {TIER_LABEL[userTier]}
            </span>
            {userTier !== 'premium' && onRequestUpgrade ? (
              <button
                type="button"
                onClick={() => onRequestUpgrade(userTier === 'standard' ? 'premium' : 'standard')}
                className="hidden rounded-full border border-[#890D32]/25 bg-white px-3.5 py-2 text-xs font-bold text-[#890D32] transition hover:bg-[#FCEEF2] sm:inline-flex"
              >
                Upgrade plan
              </button>
            ) : null}
            <button
              type="button"
              disabled={saving}
              onClick={handleDiscard}
              className="hidden rounded-full border border-[#F2DCE4] bg-white px-3.5 py-2 text-xs font-bold text-slate-600 transition hover:bg-[#FCEEF2] sm:inline-flex"
            >
              Discard
            </button>
            {event.status === 'draft' && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave(true)}
                className="rounded-full border border-[#890D32] bg-white px-3.5 py-2 text-xs font-bold text-[#890D32] transition hover:bg-[#FCEEF2] disabled:opacity-60 sm:px-4"
              >
                Save &amp; Publish
              </button>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave(false)}
              className="rounded-full bg-[#890D32] px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-[#6E0927] disabled:opacity-60 sm:px-5"
            >
              {saving ? 'Saving...' : 'Save design'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex-1 overflow-y-auto">
        <main className="mx-auto grid max-w-[1400px] gap-6 px-4 pb-28 pt-5 sm:px-6 lg:grid-cols-[minmax(380px,480px)_1fr] lg:pb-10">
          {/* Controls Column */}
          <section className="min-w-0">
            {notice ? (
              <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-[#F2DCE4] bg-[#FCEEF2] px-4 py-3 text-xs text-[#4A0A1F]">
                <span>{notice.text}</span>
                {onRequestUpgrade && notice.tier ? (
                  <button
                    type="button"
                    onClick={() => onRequestUpgrade(notice.tier!)}
                    className="shrink-0 rounded-full bg-[#890D32] px-3 py-1.5 text-[11px] font-bold text-white"
                  >
                    Upgrade
                  </button>
                ) : null}
              </div>
            ) : null}

            {errorMsg ? (
              <div className="mb-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800">
                {errorMsg}
              </div>
            ) : null}

            {/* Tabs */}
            <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0" role="tablist">
              {TABS.map((t) => {
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveTab(t.id)}
                    className={`shrink-0 rounded-full px-4 py-2 text-xs font-bold transition ${
                      active
                        ? 'bg-[#890D32] text-white shadow-sm'
                        : 'border border-[#F2DCE4] bg-white text-[#890D32] hover:bg-[#FCEEF2]'
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>

            {/* Active Tab Panel */}
            <div className="rounded-3xl border border-[#F2DCE4] bg-white p-5 shadow-sm sm:p-6">
              {activeTab === 'templates' ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-extrabold text-[#890D32]">Guest Gallery Templates</h3>
                      <p className="mt-1 text-xs text-slate-500">
                        Pick a complete guest gallery aesthetic paired with your subscription plan.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter templates by collection">
                    {(['All', ...GALLERY_COLLECTIONS] as const).map((col) => (
                      <button
                        key={col}
                        type="button"
                        onClick={() => setTemplateCollection(col)}
                        className={`rounded-full px-3 py-1 text-[11px] font-bold transition ${
                          templateCollection === col
                            ? 'bg-[#890D32] text-white'
                            : 'border border-[#F2DCE4] bg-[#FFF9FB] text-[#890D32] hover:bg-[#FCEEF2]'
                        }`}
                      >
                        {col}
                      </button>
                    ))}
                  </div>

                  {templateCollection === 'All' && (
                    <button
                      type="button"
                      onClick={() => {
                        updateField(
                          'gallery_template',
                          'classic-default',
                          GALLERY_TEMPLATE_TIERS['classic-default'],
                          'FluxGet Classic Cover + Grid',
                        );
                        setPreviewMode('cover');
                      }}
                      className={`w-full rounded-2xl border p-3 text-left transition ${
                        (design.gallery_template ?? 'classic-default') === 'classic-default'
                          ? 'border-[#890D32] bg-[#FCEEF2]/60 ring-1 ring-[#890D32]'
                          : 'border-[#F2DCE4] bg-white hover:border-[#890D32]/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900">FluxGet Classic Cover &amp; Grid</span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                          Classic
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500">
                        Standard FluxGet cover screen followed by classic grid gallery.
                      </p>
                    </button>
                  )}

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {GALLERY_TEMPLATE_REGISTRY.filter(
                      (entry) => templateCollection === 'All' || entry.collection === templateCollection,
                    ).map((entry) => {
                      const locked = !canUseTier(userTier, entry.tier);
                      const selected = (design.gallery_template ?? 'classic-default') === entry.id;
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          onClick={() => {
                            updateField('gallery_template', entry.id, entry.tier, entry.name);
                            if (canUseTier(userTier, entry.tier)) {
                              setPreviewMode('gallery');
                            }
                          }}
                          className={`flex flex-col justify-between gap-2 rounded-2xl border p-3 text-left transition ${
                            selected
                              ? 'border-[#890D32] bg-[#FCEEF2]/60 ring-1 ring-[#890D32]'
                              : 'border-[#F2DCE4] bg-white hover:border-[#890D32]/50'
                          } ${locked ? 'opacity-80' : ''}`}
                        >
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-xs font-bold text-slate-900">{entry.name}</span>
                              {renderTierBadge(entry.tier)}
                            </div>
                            <p className="mt-0.5 text-[11px] font-medium text-[#890D32]/85">
                              {entry.tagline}
                            </p>
                            <p className="mt-1 line-clamp-2 text-[11px] text-slate-500">
                              {entry.description}
                            </p>
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-1">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                              {entry.collection}
                            </span>
                            <div className="flex items-center gap-1" aria-hidden="true">
                              <span
                                className="h-3.5 w-3.5 rounded-full border border-black/15"
                                style={{ backgroundColor: entry.defaultTheme.backgroundColor }}
                              />
                              <span
                                className="h-3.5 w-3.5 rounded-full border border-black/15"
                                style={{ backgroundColor: entry.defaultTheme.surfaceColor }}
                              />
                              <span
                                className="h-3.5 w-3.5 rounded-full border border-black/15"
                                style={{ backgroundColor: entry.defaultTheme.accentColor }}
                              />
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {activeTab === 'cover' ? (
                <div className="space-y-6">
                  <div>
                    <h3 className="text-sm font-extrabold text-[#890D32]">Cover Template</h3>
                    <p className="mt-1 text-xs text-slate-500">
                      Choose how guests first experience &ldquo;{event.name}&rdquo;.
                    </p>
                    <div className="mt-3 grid grid-cols-2 gap-2.5">
                      {(Object.keys(COVER_TEMPLATES) as CoverTemplateId[]).map((tplId) => {
                        const meta = COVER_TEMPLATES[tplId];
                        const locked = !canUseTier(userTier, meta.need);
                        const selected = design.template === tplId;
                        return (
                          <button
                            key={tplId}
                            type="button"
                            onClick={() =>
                              updateField('template', tplId, meta.need, meta.name)
                            }
                            className={`flex flex-col items-start gap-2 rounded-2xl border p-3 text-left transition ${
                              selected
                                ? 'border-[#890D32] bg-[#FCEEF2]/60 ring-1 ring-[#890D32]'
                                : 'border-[#F2DCE4] bg-white hover:border-[#890D32]/50'
                            } ${locked ? 'opacity-75' : ''}`}
                          >
                            <div className="flex w-full items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-900">{meta.name}</span>
                              {renderTierBadge(meta.need)}
                            </div>
                            <span className="text-[11px] text-slate-500">
                              {tplId === 'classic'
                                ? 'Centered arch frame'
                                : tplId === 'full'
                                  ? 'Edge-to-edge hero'
                                  : tplId === 'split'
                                    ? '50/50 editorial split'
                                    : tplId === 'cinematic'
                                      ? 'Letterbox film bars'
                                      : tplId === 'editorial'
                                        ? 'Magazine masthead'
                                        : tplId === 'minimal'
                                          ? 'Framed fine-art print'
                                          : tplId === 'frames'
                                            ? 'Layered photo stack'
                                            : 'Calligraphy signature'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Cover Image Picker & Upload */}
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-extrabold text-[#890D32]">Cover Photo</h3>
                      <label className="cursor-pointer rounded-full border border-[#F2DCE4] bg-[#FCEEF2] px-3 py-1 text-[11px] font-bold text-[#890D32] transition hover:bg-[#f8dce5]">
                        {uploadingKind === 'cover' ? 'Uploading...' : 'Upload new photo'}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          disabled={uploadingKind !== null}
                          onChange={(e) => {
                            void handleUploadAsset('cover', e.target.files?.[0]);
                            e.currentTarget.value = '';
                          }}
                        />
                      </label>
                    </div>
                    {imagePhotos.length > 0 ? (
                      <div className="mt-2.5 grid grid-cols-5 gap-2">
                        {imagePhotos.slice(0, 10).map((p) => {
                          const selected = design.cover_image_reference === p.id;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => updateField('cover_image_reference', p.id)}
                              className={`relative aspect-square overflow-hidden rounded-xl border-2 transition ${
                                selected
                                  ? 'border-[#890D32] ring-2 ring-[#890D32]/30'
                                  : 'border-transparent hover:border-[#F2DCE4]'
                              }`}
                            >
                              <img
                                src={p.thumbnail_url}
                                alt={p.original_filename}
                                className="h-full w-full object-cover"
                              />
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="mt-2 text-xs text-slate-500">
                        Upload a cover photo above or add photos to the album to pick one here.
                      </p>
                    )}
                  </div>

                  {/* Welcome Message */}
                  <div className="space-y-3 border-t border-[#F2DCE4] pt-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-extrabold text-[#890D32]">Welcome Message</h3>
                      {renderTierBadge('standard')}
                    </div>
                    <input
                      type="text"
                      maxLength={80}
                      placeholder="Heading (e.g. Welcome to our celebration)"
                      value={design.welcome_heading}
                      onChange={(e) =>
                        updateField(
                          'welcome_heading',
                          e.target.value,
                          'standard',
                          'Welcome message',
                        )
                      }
                      className="w-full rounded-xl border border-[#F2DCE4] px-3 py-2 text-xs text-slate-900 focus:border-[#890D32] focus:outline-none"
                    />
                    <input
                      type="text"
                      maxLength={100}
                      placeholder="Subtitle (e.g. Thank you for celebrating with us)"
                      value={design.welcome_subtitle}
                      onChange={(e) =>
                        updateField(
                          'welcome_subtitle',
                          e.target.value,
                          'standard',
                          'Welcome subtitle',
                        )
                      }
                      className="w-full rounded-xl border border-[#F2DCE4] px-3 py-2 text-xs text-slate-900 focus:border-[#890D32] focus:outline-none"
                    />
                    <textarea
                      rows={2}
                      maxLength={220}
                      placeholder="Short note for guests..."
                      value={design.welcome_description}
                      onChange={(e) =>
                        updateField(
                          'welcome_description',
                          e.target.value,
                          'standard',
                          'Welcome note',
                        )
                      }
                      className="w-full rounded-xl border border-[#F2DCE4] px-3 py-2 text-xs text-slate-900 focus:border-[#890D32] focus:outline-none"
                    />
                  </div>
                </div>
              ) : null}

              {activeTab === 'style' ? (
                <div className="space-y-6">
                  <div>
                    <h3 className="text-sm font-extrabold text-[#890D32]">Color Theme</h3>
                    <div className="mt-3 space-y-2">
                      {(Object.keys(GUEST_THEMES) as Array<Exclude<GuestThemeId, 'custom'>>).map(
                        (themeId) => {
                          const t = GUEST_THEMES[themeId];
                          const locked = !canUseTier(userTier, t.need);
                          const selected = design.theme === themeId;
                          return (
                            <button
                              key={themeId}
                              type="button"
                              onClick={() => updateField('theme', themeId, t.need, t.name)}
                              className={`flex w-full items-center justify-between gap-3 rounded-2xl border p-3 text-left transition ${
                                selected
                                  ? 'border-[#890D32] bg-[#FCEEF2]/60 ring-1 ring-[#890D32]'
                                  : 'border-[#F2DCE4] bg-white hover:border-[#890D32]/50'
                              } ${locked ? 'opacity-75' : ''}`}
                            >
                              <div className="flex items-center gap-3">
                                <div className="flex -space-x-1">
                                  <span
                                    className="h-5 w-5 rounded-full border border-black/10"
                                    style={{ background: t.bg }}
                                  />
                                  <span
                                    className="h-5 w-5 rounded-full border border-black/10"
                                    style={{ background: t.accent }}
                                  />
                                  <span
                                    className="h-5 w-5 rounded-full border border-black/10"
                                    style={{ background: t.text }}
                                  />
                                </div>
                                <span className="text-xs font-bold text-slate-900">{t.name}</span>
                              </div>
                              {renderTierBadge(t.need)}
                            </button>
                          );
                        },
                      )}

                      {/* Custom Colors */}
                      <button
                        type="button"
                        onClick={() =>
                          updateField('theme', 'custom', 'premium', 'Custom color palette')
                        }
                        className={`flex w-full items-center justify-between gap-3 rounded-2xl border p-3 text-left transition ${
                          design.theme === 'custom'
                            ? 'border-[#890D32] bg-[#FCEEF2]/60 ring-1 ring-[#890D32]'
                            : 'border-[#F2DCE4] bg-white hover:border-[#890D32]/50'
                        } ${!canUseTier(userTier, 'premium') ? 'opacity-75' : ''}`}
                      >
                        <span className="text-xs font-bold text-slate-900">Custom Colors</span>
                        {renderTierBadge('premium')}
                      </button>

                      {design.theme === 'custom' && canUseTier(userTier, 'premium') ? (
                        <div className="grid grid-cols-3 gap-2 rounded-2xl border border-[#F2DCE4] bg-[#FFF9FB] p-3">
                          <label className="text-[11px] font-semibold text-slate-700">
                            Background
                            <input
                              type="color"
                              value={design.background_color}
                              onChange={(e) =>
                                updateField(
                                  'background_color',
                                  e.target.value,
                                  'premium',
                                  'Custom color',
                                )
                              }
                              className="mt-1 h-8 w-full cursor-pointer rounded border border-[#F2DCE4] bg-white"
                            />
                          </label>
                          <label className="text-[11px] font-semibold text-slate-700">
                            Accent
                            <input
                              type="color"
                              value={design.accent_color}
                              onChange={(e) =>
                                updateField(
                                  'accent_color',
                                  e.target.value,
                                  'premium',
                                  'Custom color',
                                )
                              }
                              className="mt-1 h-8 w-full cursor-pointer rounded border border-[#F2DCE4] bg-white"
                            />
                          </label>
                          <label className="text-[11px] font-semibold text-slate-700">
                            Text
                            <input
                              type="color"
                              value={design.text_color}
                              onChange={(e) =>
                                updateField('text_color', e.target.value, 'premium', 'Custom color')
                              }
                              className="mt-1 h-8 w-full cursor-pointer rounded border border-[#F2DCE4] bg-white"
                            />
                          </label>
                          {lowContrast ? (
                            <p className="col-span-3 text-[11px] font-medium text-amber-700">
                              Text contrast is low against the background. Consider a darker or lighter text color.
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {/* Typography */}
                  <div className="border-t border-[#F2DCE4] pt-4">
                    <h3 className="text-sm font-extrabold text-[#890D32]">Title Typography</h3>
                    <div className="mt-3 space-y-2">
                      {(Object.keys(GUEST_FONTS) as GuestFontId[]).map((fontId) => {
                        const f = GUEST_FONTS[fontId];
                        const locked = !canUseTier(userTier, f.need);
                        const selected = design.font === fontId;
                        return (
                          <button
                            key={fontId}
                            type="button"
                            onClick={() => updateField('font', fontId, f.need, f.name)}
                            className={`flex w-full items-center justify-between gap-3 rounded-2xl border p-3 text-left transition ${
                              selected
                                ? 'border-[#890D32] bg-[#FCEEF2]/60 ring-1 ring-[#890D32]'
                                : 'border-[#F2DCE4] bg-white hover:border-[#890D32]/50'
                            } ${locked ? 'opacity-75' : ''}`}
                          >
                            <div>
                              <p
                                className="text-base text-slate-900"
                                style={{
                                  fontFamily: f.family,
                                  fontWeight: f.weight,
                                  fontStyle: f.italic ? 'italic' : 'normal',
                                }}
                              >
                                {event.name}
                              </p>
                              <p className="text-[11px] text-slate-500">{f.name}</p>
                            </div>
                            {renderTierBadge(f.need)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : null}

              {activeTab === 'animation' ? (
                <div className="space-y-3">
                  <h3 className="text-sm font-extrabold text-[#890D32]">Cover Entrance Animation</h3>
                  <p className="text-xs text-slate-500">
                    Controls how the cover reveals when a guest opens your QR link.
                  </p>
                  <div className="space-y-2 pt-1">
                    {(Object.keys(GUEST_ANIMS) as GuestAnimId[]).map((animId) => {
                      const a = GUEST_ANIMS[animId];
                      const locked = !canUseTier(userTier, a.need);
                      const selected = design.animation === animId;
                      return (
                        <button
                          key={animId}
                          type="button"
                          onClick={() => {
                            updateField('animation', animId, a.need, a.name);
                            if (canUseTier(userTier, a.need)) {
                              setPreviewMode('cover');
                              setAnimKey((k) => k + 1);
                            }
                          }}
                          className={`flex w-full items-center justify-between gap-3 rounded-2xl border p-3 text-left transition ${
                            selected
                              ? 'border-[#890D32] bg-[#FCEEF2]/60 ring-1 ring-[#890D32]'
                              : 'border-[#F2DCE4] bg-white hover:border-[#890D32]/50'
                          } ${locked ? 'opacity-75' : ''}`}
                        >
                          <div className="flex items-center gap-3">
                            <div
                              className={`fg-ad ${animId !== 'none' ? `fg-ad-${animId}` : ''}`}
                              aria-hidden="true"
                            >
                              <i />
                              <i />
                            </div>
                            <div>
                              <p className="text-xs font-bold text-slate-900">{a.name}</p>
                              <p className="text-[11px] text-slate-500">{a.desc}</p>
                            </div>
                          </div>
                          {renderTierBadge(a.need)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {activeTab === 'gallery' ? (
                <div className="space-y-5">
                  <div>
                    <h3 className="text-sm font-extrabold text-[#890D32]">Gallery Layout</h3>
                    <p className="mt-1 text-xs text-slate-500">
                      Choose how uploaded photos appear in the guest gallery.
                    </p>
                    <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {(Object.keys(GUEST_LAYOUTS) as GuestGalleryLayoutId[]).map((layoutId) => {
                        const l = GUEST_LAYOUTS[layoutId];
                        const locked = !canUseTier(userTier, l.need);
                        const selected = design.gallery_layout === layoutId;
                        return (
                          <button
                            key={layoutId}
                            type="button"
                            onClick={() => {
                              updateField('gallery_layout', layoutId, l.need, l.name);
                              if (canUseTier(userTier, l.need)) {
                                setPreviewMode('gallery');
                              }
                            }}
                            className={`flex flex-col gap-2 rounded-2xl border p-3 text-left transition ${
                              selected
                                ? 'border-[#890D32] bg-[#FCEEF2]/60 ring-1 ring-[#890D32]'
                                : 'border-[#F2DCE4] bg-white hover:border-[#890D32]/50'
                            } ${locked ? 'opacity-75' : ''}`}
                          >
                            <div className="w-full overflow-hidden rounded-xl border border-[#F2DCE4] bg-[#FFF9FB]">
                              {LAYOUT_THUMBNAILS[layoutId]}
                            </div>
                            <div className="flex w-full items-center justify-between gap-2">
                              <div>
                                <p className="text-xs font-bold text-slate-900">{l.name}</p>
                                <p className="text-[11px] text-slate-500">{l.desc}</p>
                              </div>
                              {renderTierBadge(l.need)}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid gap-3.5 border-t border-[#F2DCE4] pt-4">
                    <div>
                      <span className="block text-xs font-semibold text-slate-700">Photo Spacing</span>
                      <div className="mt-1.5 grid grid-cols-3 gap-2">
                        {(Object.keys(IMAGE_SPACINGS) as ImageSpacingId[]).map((spacingId) => (
                          <button
                            key={spacingId}
                            type="button"
                            onClick={() => {
                              setDesign((prev) => ({ ...prev, image_spacing: spacingId }));
                              setPreviewMode('gallery');
                            }}
                            className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${
                              (design.image_spacing ?? 'comfortable') === spacingId
                                ? 'border-[#890D32] bg-[#FCEEF2] text-[#890D32]'
                                : 'border-[#F2DCE4] bg-white text-slate-600'
                            }`}
                          >
                            {IMAGE_SPACINGS[spacingId].label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <span className="block text-xs font-semibold text-slate-700">Corner Style</span>
                      <div className="mt-1.5 grid grid-cols-3 gap-2">
                        {(Object.keys(IMAGE_RADII) as ImageRadiusId[]).map((radiusId) => (
                          <button
                            key={radiusId}
                            type="button"
                            onClick={() => {
                              setDesign((prev) => ({ ...prev, image_radius: radiusId }));
                              setPreviewMode('gallery');
                            }}
                            className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${
                              (design.image_radius ?? 'rounded') === radiusId
                                ? 'border-[#890D32] bg-[#FCEEF2] text-[#890D32]'
                                : 'border-[#F2DCE4] bg-white text-slate-600'
                            }`}
                          >
                            {IMAGE_RADII[radiusId].label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <span className="block text-xs font-semibold text-slate-700">Gallery Header Alignment</span>
                      <div className="mt-1.5 grid grid-cols-2 gap-2">
                        {(Object.keys(HEADER_ALIGNS) as HeaderAlignId[]).map((alignId) => (
                          <button
                            key={alignId}
                            type="button"
                            onClick={() => {
                              setDesign((prev) => ({ ...prev, header_align: alignId }));
                              setPreviewMode('gallery');
                            }}
                            className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${
                              (design.header_align ?? 'center') === alignId
                                ? 'border-[#890D32] bg-[#FCEEF2] text-[#890D32]'
                                : 'border-[#F2DCE4] bg-white text-slate-600'
                            }`}
                          >
                            {HEADER_ALIGNS[alignId]}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}

              {activeTab === 'branding' ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-extrabold text-[#890D32]">Studio Branding</h3>
                    {renderTierBadge('premium')}
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Studio or Photographer Name
                      <input
                        type="text"
                        maxLength={80}
                        placeholder="e.g. Lumen Studio"
                        value={design.studio_name}
                        onChange={(e) =>
                          updateField('studio_name', e.target.value, 'premium', 'Studio branding')
                        }
                        className="mt-1 w-full rounded-xl border border-[#F2DCE4] px-3 py-2 text-xs text-slate-900 focus:border-[#890D32] focus:outline-none"
                      />
                    </label>
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-700">Studio Logo</span>
                      <div className="flex items-center gap-2">
                        {design.photographer_logo_reference ? (
                          <button
                            type="button"
                            onClick={() =>
                              updateField(
                                'photographer_logo_reference',
                                null,
                                'premium',
                                'Studio logo',
                              )
                            }
                            className="text-[11px] font-semibold text-rose-700 hover:underline"
                          >
                            Remove
                          </button>
                        ) : null}
                        <label className="cursor-pointer rounded-full border border-[#F2DCE4] bg-[#FCEEF2] px-3 py-1 text-[11px] font-bold text-[#890D32] hover:bg-[#f8dce5]">
                          {uploadingKind === 'logo' ? 'Uploading...' : 'Upload logo'}
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            disabled={uploadingKind !== null}
                            onChange={(e) => {
                              void handleUploadAsset('logo', e.target.files?.[0]);
                              e.currentTarget.value = '';
                            }}
                          />
                        </label>
                      </div>
                    </div>
                    {logoImageUrl ? (
                      <div className="mt-2 inline-flex items-center rounded-xl border border-[#F2DCE4] bg-[#FFF9FB] p-2">
                        <img
                          src={logoImageUrl}
                          alt="Studio logo"
                          className="h-8 w-auto max-w-[140px] object-contain"
                        />
                      </div>
                    ) : null}
                  </div>

                  <div>
                    <span className="block text-xs font-semibold text-slate-700">Logo Position</span>
                    <div className="mt-2 grid grid-cols-3 gap-2">
                      {(Object.keys(BRANDING_POSITIONS) as BrandingPositionId[]).map((pos) => (
                        <button
                          key={pos}
                          type="button"
                          onClick={() =>
                            updateField('branding_position', pos, 'premium', 'Logo placement')
                          }
                          className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${
                            design.branding_position === pos
                              ? 'border-[#890D32] bg-[#FCEEF2] text-[#890D32]'
                              : 'border-[#F2DCE4] bg-white text-slate-600'
                          }`}
                        >
                          {BRANDING_POSITIONS[pos]}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="flex items-center justify-between gap-3 rounded-2xl border border-[#F2DCE4] bg-[#FFF9FB] p-3">
                    <div>
                      <span className="block text-xs font-bold text-slate-900">
                        Subtle preview watermark
                      </span>
                      <span className="block text-[11px] text-slate-500">
                        Displays your studio name lightly on cover &amp; gallery tiles.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={design.watermark_enabled}
                      onChange={(e) =>
                        updateField(
                          'watermark_enabled',
                          e.target.checked,
                          'premium',
                          'Watermark overlay',
                        )
                      }
                      className="h-4 w-4 accent-[#890D32]"
                    />
                  </label>
                </div>
              ) : null}
            </div>

            <p className="mt-4 text-center text-xs text-slate-500">
              <button
                type="button"
                onClick={handleReset}
                className="font-semibold text-[#890D32] underline-offset-2 hover:underline"
              >
                Reset to plan default
              </button>
            </p>
          </section>

          {/* Desktop Live Preview */}
          <aside className="hidden lg:block">
            <div className="sticky top-[84px]">
              <div className="mb-3 flex flex-wrap items-center justify-center gap-2">
                <div className="inline-flex rounded-full border border-[#F2DCE4] bg-white p-1">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('cover')}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                      previewMode === 'cover'
                        ? 'bg-[#890D32] text-white'
                        : 'text-[#890D32] hover:bg-[#FCEEF2]'
                    }`}
                  >
                    Cover
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode('gallery')}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                      previewMode === 'gallery'
                        ? 'bg-[#890D32] text-white'
                        : 'text-[#890D32] hover:bg-[#FCEEF2]'
                    }`}
                  >
                    Gallery
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setPreviewMode('cover');
                    setAnimKey((k) => k + 1);
                  }}
                  className="rounded-full border border-[#F2DCE4] bg-white px-3.5 py-2 text-xs font-bold text-[#890D32] transition hover:bg-[#FCEEF2]"
                >
                  &#8635; Replay intro
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setPreviewMode((m) => (m === 'expired' ? 'cover' : 'expired'))
                  }
                  className={`rounded-full border px-3.5 py-2 text-xs font-bold transition ${
                    previewMode === 'expired'
                      ? 'border-[#890D32] bg-[#FCEEF2] text-[#890D32]'
                      : 'border-[#F2DCE4] bg-white text-[#890D32] hover:bg-[#FCEEF2]'
                  }`}
                >
                  Expired screen
                </button>

                <div className="inline-flex rounded-full border border-[#F2DCE4] bg-white p-1">
                  <button
                    type="button"
                    onClick={() => setPreviewViewport('mobile')}
                    className={`rounded-full px-3 py-1.5 text-xs font-bold transition ${
                      previewViewport === 'mobile'
                        ? 'bg-[#890D32] text-white'
                        : 'text-[#890D32] hover:bg-[#FCEEF2]'
                    }`}
                  >
                    Mobile
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewViewport('desktop')}
                    className={`rounded-full px-3 py-1.5 text-xs font-bold transition ${
                      previewViewport === 'desktop'
                        ? 'bg-[#890D32] text-white'
                        : 'text-[#890D32] hover:bg-[#FCEEF2]'
                    }`}
                  >
                    Desktop
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setFullOpen(true)}
                  className="rounded-full bg-[#890D32] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#6E0927]"
                >
                  Open full guest view
                </button>
              </div>

              {previewViewport === 'mobile' ? (
                <div
                  ref={phoneWrapRef}
                  className="mx-auto w-full max-w-[390px]"
                  style={{ height: Math.round(800 * phoneScale) }}
                >
                  <div
                    className="fg-gx-phone"
                    style={{ transform: `scale(${phoneScale})` }}
                  >
                    <div className="fg-gx-phone-screen">
                      <GuestExperienceView
                        design={design}
                        albumId={event.id}
                        albumTitle={event.name}
                        eventDate={event.event_date}
                        location={event.location}
                        description={event.description}
                        coverImageUrl={coverImageUrl}
                        logoImageUrl={logoImageUrl}
                        previewPhotos={previewPhotos}
                        mode={previewMode}
                        animKey={animKey}
                        onExploreGallery={() => setPreviewMode('gallery')}
                        onBackToCover={() => setPreviewMode('cover')}
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="fg-gx-desktop">
                  <GuestExperienceView
                    design={design}
                    albumId={event.id}
                    albumTitle={event.name}
                    eventDate={event.event_date}
                    location={event.location}
                    description={event.description}
                    coverImageUrl={coverImageUrl}
                    logoImageUrl={logoImageUrl}
                    previewPhotos={previewPhotos}
                    mode={previewMode}
                    animKey={animKey}
                    onExploreGallery={() => setPreviewMode('gallery')}
                    onBackToCover={() => setPreviewMode('cover')}
                  />
                </div>
              )}

              <p className="mt-3 text-center text-xs text-slate-400">
                Exactly what guests see after scanning the QR code.
              </p>
            </div>
          </aside>
        </main>
      </div>

      {/* Mobile Bottom Preview Bar */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-[#F2DCE4] bg-white p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden">
        <button
          type="button"
          onClick={() => setFullOpen(true)}
          className="flex w-full items-center justify-center gap-2 rounded-full bg-[#890D32] px-5 py-3.5 text-sm font-bold text-white shadow-md"
        >
          Preview as guest
        </button>
      </div>

      {/* Full Screen Guest View Sheet */}
      {fullOpen ? (
        <div className="fixed inset-0 z-[60] flex justify-center bg-black/75">
          <div className="relative h-full w-full lg:max-w-[460px]">
            <div className="h-full w-full bg-white">
              <GuestExperienceView
                design={design}
                albumId={event.id}
                albumTitle={event.name}
                eventDate={event.event_date}
                location={event.location}
                description={event.description}
                coverImageUrl={coverImageUrl}
                logoImageUrl={logoImageUrl}
                previewPhotos={previewPhotos}
                mode={previewMode}
                animKey={animKey}
                onExploreGallery={() => setPreviewMode('gallery')}
                onBackToCover={() => setPreviewMode('cover')}
              />
            </div>
            <button
              type="button"
              onClick={() => setFullOpen(false)}
              className="absolute bottom-4 right-4 z-[70] rounded-full bg-black/70 px-4 py-2 text-xs font-bold text-white shadow-lg"
              aria-label="Close preview"
            >
              &#10005; Close
            </button>
          </div>
        </div>
      ) : null}

      {/* Saved Toast */}
      {savedToast ? (
        <div className="fixed bottom-20 left-1/2 z-[75] -translate-x-1/2 rounded-2xl bg-[#4A0A1F] px-4 py-3 text-sm font-semibold text-white shadow-lg lg:bottom-6">
          {savedToast}
        </div>
      ) : null}
    </div>
  );
};
