import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Calendar,
  Camera,
  CheckSquare,
  Download,
  Lock,
  MapPin,
  ScanFace,
  Search,
  ShieldAlert,
  Square,
  Upload,
  X,
} from 'lucide-react';
import {
  getUploadBatchLimitError,
  type MediaQueryOptions,
  type StudioMediaItem,
} from '../../shared/types/studio.ts';
import { sizeOf } from '../../shared/utils/format.ts';
import { FaceScanModal } from '../components/FaceScanModal.tsx';
import { GuestExperienceView } from '../components/guest-experience/GuestExperienceView.tsx';
import { GuestGalleryGrid } from '../components/guest-experience/GuestGalleryGrid.tsx';
import { MediaLightboxModal } from '../components/MediaLightboxModal.tsx';
import {
  DEFAULT_GUEST_DESIGN,
  GUEST_FONTS,
  onAccentColor,
  resolveGalleryPresentation,
  resolveGuestThemeVars,
} from '../data/guestDesign.ts';
import { adaptFluxGetAlbumForTemplate } from '../templates/fluxgetTemplateAdapter.ts';
import { getGalleryTemplateById, isGalleryTemplateId } from '../templates/registry.ts';
import * as publicAlbumService from '../services/publicAlbumService.ts';
import { toFriendlyErrorMessage } from '../../shared/utils/errorMessage.ts';
import '../studio.css';

function formatDuration(ms: number | null): string {
  if (!ms || ms <= 0) return 'Video';
  const sec = Math.floor(ms / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

export function PublicAlbumPage() {
  const { shareToken = '' } = useParams<{ shareToken: string }>();

  const [lookup, setLookup] = useState<publicAlbumService.PublicAlbumLookup | null>(null);
  const [loadingLookup, setLoadingLookup] = useState(true);
  const [pin, setPin] = useState('');
  const [contact, setContact] = useState('');
  const [otpChallengeId, setOtpChallengeId] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);

  const [items, setItems] = useState<StudioMediaItem[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [query, setQuery] = useState<MediaQueryOptions>({ page: 1, limit: 40, type: 'all', sort: 'newest', q: '' });

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [zipBusy, setZipBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [selfieOpen, setSelfieOpen] = useState(false);
  const [selfieFilterIds, setSelfieFilterIds] = useState<string[] | null>(null);
  const [selfieDisclaimer, setSelfieDisclaimer] = useState<string | null>(null);
  const [selfieBusy, setSelfieBusy] = useState(false);
  const [selfieError, setSelfieError] = useState<string | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [viewStage, setViewStage] = useState<'cover' | 'gallery'>('cover');
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => {
    if (typeof window === 'undefined' || !shareToken) return [];
    try {
      const raw = window.localStorage.getItem(`fg_tpl_favs_${shareToken}`);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    document.documentElement.style.backgroundColor = '#ffffff';
  }, []);

  const loadLookup = useCallback(async () => {
    if (!shareToken) return;
    setLoadingLookup(true);
    try {
      const res = await publicAlbumService.fetchPublicAlbum(shareToken);
      setLookup(res);
    } finally {
      setLoadingLookup(false);
    }
  }, [shareToken]);

  useEffect(() => {
    if (!shareToken) return;
    let active = true;
    publicAlbumService
      .fetchPublicAlbum(shareToken)
      .then((res) => {
        if (active) setLookup(res);
      })
      .finally(() => {
        if (active) setLoadingLookup(false);
      });
    return () => {
      active = false;
    };
  }, [shareToken]);

  useEffect(() => {
    if (!shareToken || !lookup?.ok || !lookup.unlocked) return;
    let active = true;
    const append = (query.page ?? 1) > 1;
    publicAlbumService
      .listPublicMedia(shareToken, query)
      .then((res) => {
        if (!active) return;
        setItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setTotal(res.total);
        setHasMore(res.has_more);
        setMediaError(null);
      })
      .catch((err) => {
        if (active) setMediaError(toFriendlyErrorMessage(err, 'Could not load gallery media. Please refresh and try again.'));
      })
      .finally(() => {
        if (active) setMediaLoading(false);
      });
    return () => {
      active = false;
    };
  }, [shareToken, lookup?.ok, lookup?.unlocked, query]);

  const handlePinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pin.trim()) return;
    setUnlockError(null);
    setUnlockBusy(true);
    const res = await publicAlbumService.unlockPublicAlbumWithPin(shareToken, pin.trim());
    setUnlockBusy(false);
    if (!res.ok) {
      setUnlockError(res.error ?? 'Incorrect PIN');
      return;
    }
    await loadLookup();
  };

  const handleOtpRequest = async (e: FormEvent) => {
    e.preventDefault();
    if (!contact.trim()) return;
    setUnlockError(null);
    setUnlockBusy(true);
    const res = await publicAlbumService.requestPublicAlbumOtp(shareToken, contact.trim());
    setUnlockBusy(false);
    if (!res.ok || !res.challengeId) {
      setUnlockError(res.error ?? 'Could not send verification code');
      return;
    }
    setOtpChallengeId(res.challengeId);
  };

  const handleOtpVerify = async (e: FormEvent) => {
    e.preventDefault();
    if (!otpChallengeId || !otpCode.trim()) return;
    setUnlockError(null);
    setUnlockBusy(true);
    const res = await publicAlbumService.verifyPublicAlbumOtp(shareToken, otpChallengeId, otpCode.trim());
    setUnlockBusy(false);
    if (!res.ok) {
      setUnlockError(res.error ?? 'Invalid verification code');
      return;
    }
    await loadLookup();
  };

  const handleSelfieUpload = async (file: File | undefined) => {
    if (!file) return;
    setNotice(null);
    setSelfieError(null);
    setSelfieBusy(true);
    try {
      const res = await publicAlbumService.searchPublicSelfie(shareToken, file);
      if (res.selfieFacesDetected === 0) {
        setSelfieError('No clear face detected. Center your face in good light and try again.');
        return;
      }
      setSelfieFilterIds(res.matchedIds);
      setSelfieDisclaimer(res.disclaimer);
      setSelfieOpen(false);
    } catch (err) {
      setSelfieError(toFriendlyErrorMessage(err, 'Face scan failed. Please try again.'));
    } finally {
      setSelfieBusy(false);
    }
  };

  const handleZipDownload = async (ids?: string[]) => {
    if (!lookup?.album) return;
    setZipBusy(true);
    setNotice(null);
    try {
      await publicAlbumService.downloadPublicZip(shareToken, lookup.album.title, ids);
    } catch (err) {
      setNotice(toFriendlyErrorMessage(err, 'Could not download photos. Please try again.'));
    } finally {
      setZipBusy(false);
    }
  };

  if (loadingLookup) {
    return (
      <div className="fg-studio grid min-h-screen place-items-center px-4">
        <div className="fg-studio-card grid max-w-md gap-3 p-8 text-center">
          <div className="fg-logo mx-auto">
            FLUX<b>GET</b>
          </div>
          <div className="text-[15px] font-semibold" style={{ color: 'var(--muted)' }}>
            Opening gallery…
          </div>
        </div>
      </div>
    );
  }

  if (!lookup?.ok || !lookup.album) {
    return (
      <div className="fg-studio grid min-h-screen place-items-center px-4">
        <div className="fg-studio-card grid max-w-md gap-4 !rounded-[28px] p-8 text-center">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-full" style={{ background: 'var(--blush)', color: 'var(--maroon)' }}>
            <ShieldAlert size={22} aria-hidden="true" />
          </div>
          <h1 className="!m-0 !text-[24px]">
            {lookup?.status === 410 ? 'Gallery link unavailable' : 'Album not accessible'}
          </h1>
          <p className="m-0 text-[14px]" style={{ color: 'var(--muted)' }}>
            {lookup?.errorMessage ?? 'This QR link is invalid, expired, or has been revoked by the photographer.'}
          </p>
          <Link to="/" className="fg-btn pri mx-auto !px-5 !py-2.5">
            Go to FLUXGET
          </Link>
        </div>
      </div>
    );
  }

  const album = lookup.album;
  if (!lookup.unlocked) {
    return (
      <div className="fg-studio grid min-h-screen place-items-center px-4">
        <div className="fg-studio-card grid w-full max-w-md gap-4 !rounded-[28px] p-8">
          <div className="flex items-center justify-between">
            <div className="fg-logo">
              FLUX<b>GET</b>
            </div>
            <span className="fg-studio-chip">
              <Lock size={12} aria-hidden="true" />
              Protected album
            </span>
          </div>
          <div>
            <h1 className="!m-0 !text-[24px]">{album.title}</h1>
            <p className="mt-1 mb-0 text-[13.5px]" style={{ color: 'var(--muted)' }}>
              {album.event_date}
              {album.location ? ` · ${album.location}` : ''}
            </p>
          </div>

          {lookup.protection === 'pin' && (
            <form className="grid gap-3" onSubmit={(e) => void handlePinSubmit(e)}>
              <label className="grid gap-1.5 text-[13px] font-semibold">
                Enter album PIN
                <input
                  type="password"
                  inputMode="numeric"
                  required
                  className="fg-studio-input !text-[16px] sm:!text-[14px]"
                  placeholder="4–12 digit PIN"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                />
              </label>
              {unlockError && (
                <div className="text-[12.5px] font-semibold text-rose-700" role="alert">
                  {unlockError}
                </div>
              )}
              <button type="submit" disabled={unlockBusy} className="fg-btn pri w-full !py-2.5">
                {unlockBusy ? 'Verifying…' : 'Open gallery'}
              </button>
            </form>
          )}

          {lookup.protection === 'otp' && !otpChallengeId && (
            <form className="grid gap-3" onSubmit={(e) => void handleOtpRequest(e)}>
              <label className="grid gap-1.5 text-[13px] font-semibold">
                Email or phone for one-time code
                <input
                  required
                  className="fg-studio-input"
                  placeholder="guest@example.com"
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                />
              </label>
              {unlockError && (
                <div className="text-[12.5px] font-semibold text-rose-700" role="alert">
                  {unlockError}
                </div>
              )}
              <button type="submit" disabled={unlockBusy} className="fg-btn pri w-full !py-2.5">
                {unlockBusy ? 'Sending code…' : 'Send verification code'}
              </button>
            </form>
          )}

          {lookup.protection === 'otp' && otpChallengeId && (
            <form className="grid gap-3" onSubmit={(e) => void handleOtpVerify(e)}>
              <label className="grid gap-1.5 text-[13px] font-semibold">
                Enter 6-digit code
                <input
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  className="fg-studio-input !text-[16px] sm:!text-[14px]"
                  placeholder="123456"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                />
              </label>
              {unlockError && (
                <div className="text-[12.5px] font-semibold text-rose-700" role="alert">
                  {unlockError}
                </div>
              )}
              <button type="submit" disabled={unlockBusy} className="fg-btn pri w-full !py-2.5">
                {unlockBusy ? 'Checking…' : 'Unlock gallery'}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  const displayedItems =
    selfieFilterIds !== null ? items.filter((i) => selfieFilterIds.includes(i.id)) : items;

  const visibleIdSet = new Set(displayedItems.map((i) => i.id));
  const activeSelected = Array.from(selectedIds).filter((id) => visibleIdSet.has(id));
  const allSelected = displayedItems.length > 0 && activeSelected.length === displayedItems.length;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (allSelected) setSelectedIds(new Set());
    else setSelectedIds(new Set(displayedItems.map((i) => i.id)));
  };

  const guestDesign = { ...DEFAULT_GUEST_DESIGN, ...(album.guest_design ?? {}) };
  const themeVars = resolveGuestThemeVars(guestDesign);
  const fontCfg = GUEST_FONTS[guestDesign.font] ?? GUEST_FONTS.serif;
  const { headerAlign } = resolveGalleryPresentation(guestDesign);
  const imageItems = items.filter((i) => i.media_type === 'image');
  const firstImageThumb = imageItems[0]?.preview_url || imageItems[0]?.thumbnail_url || null;
  const coverImageUrl = guestDesign.cover_image_reference || album.cover_thumbnail_url || firstImageThumb;
  const logoImageUrl = guestDesign.photographer_logo_reference || null;
  const studioBrandName = guestDesign.studio_name.trim() || null;

  const toggleFavoriteId = (photoId: string) => {
    setFavoriteIds((prev) => {
      const next = prev.includes(photoId)
        ? prev.filter((id) => id !== photoId)
        : [...prev, photoId];
      try {
        window.localStorage.setItem(`fg_tpl_favs_${shareToken}`, JSON.stringify(next));
      } catch {
        // Ignore storage quota / privacy mode errors
      }
      return next;
    });
  };

  const handleShareAlbum = async () => {
    const shareUrl = window.location.href;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: album.title, url: shareUrl });
        return;
      } catch {
        // Fall back to clipboard copy on cancel/unsupported
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setNotice('Album link copied to clipboard.');
    } catch {
      setNotice('Share this page URL directly from your browser bar.');
    }
  };

  const handleGuestUploadFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const batchErr = getUploadBatchLimitError(files.length);
    if (batchErr) {
      setNotice(batchErr);
      return;
    }
    setUploadBusy(true);
    setUploadPct(0);
    setNotice(null);
    let uploaded = 0;
    try {
      for (const [idx, f] of files.entries()) {
        const res = await publicAlbumService.uploadPublicMedia(shareToken, f, (done, tot) => {
          const frac = tot > 0 ? done / tot : 0;
          setUploadPct(Math.round(((idx + frac) / files.length) * 100));
        });
        if (res === 'uploaded') uploaded += 1;
      }
      const refreshed = await publicAlbumService.listPublicMedia(shareToken, { ...query, page: 1 });
      setItems(refreshed.items);
      setTotal(refreshed.total);
      setHasMore(refreshed.has_more);
      await loadLookup();
      setNotice(uploaded > 0 ? `Uploaded ${uploaded} item(s) to this album.` : 'Already in album.');
    } catch (err) {
      setNotice(toFriendlyErrorMessage(err, "We couldn't upload your photo. Please try again."));
    } finally {
      setUploadBusy(false);
      setUploadPct(0);
    }
  };

  if (isGalleryTemplateId(guestDesign.gallery_template)) {
    const entry = getGalleryTemplateById(guestDesign.gallery_template);
    const TemplateComponent = entry.component;
    const adapted = adaptFluxGetAlbumForTemplate(
      {
        albumId: album.id,
        title: album.title,
        eventDate: album.event_date,
        location: album.location,
        description: album.description,
        coverImageUrl,
        logoImageUrl,
        totalCount: total || album.image_count + album.video_count,
      },
      guestDesign,
      displayedItems,
    );

    const templateStatus =
      mediaLoading && items.length === 0
        ? 'loading'
        : mediaError
          ? 'error'
          : displayedItems.length === 0
            ? 'empty'
            : 'loaded';

    return (
      <div className="min-h-screen overflow-x-hidden" style={{ backgroundColor: adapted.theme.backgroundColor ?? entry.defaultTheme.backgroundColor }}>
        {(album.face_search_enabled || album.upload_enabled || selfieFilterIds !== null || notice) && (
          <div className="border-b border-black/10 bg-black/5 px-3 py-2 text-xs backdrop-blur-sm sm:px-6">
            <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {album.face_search_enabled && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelfieError(null);
                      setSelfieOpen(true);
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[#890D32] px-3.5 py-1.5 text-[12px] font-bold text-white shadow-sm transition hover:bg-[#6E0927]"
                  >
                    <ScanFace size={14} aria-hidden="true" />
                    <span>Find my photos</span>
                  </button>
                )}
                {album.upload_enabled && (
                  <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-full border border-black/15 bg-white/90 px-3.5 py-1.5 text-[12px] font-bold text-slate-900 shadow-sm transition hover:bg-white">
                    <Upload size={13} aria-hidden="true" />
                    <span>{uploadBusy ? `Uploading ${uploadPct}%` : 'Upload photos'}</span>
                    <input
                      type="file"
                      multiple
                      accept="image/*,video/*"
                      className="hidden"
                      disabled={uploadBusy}
                      onChange={(e) => {
                        const files = Array.from(e.target.files ?? []);
                        e.target.value = '';
                        void handleGuestUploadFiles(files);
                      }}
                    />
                  </label>
                )}
                {selfieFilterIds !== null && (
                  <div className="inline-flex items-center gap-2 rounded-full bg-white/90 px-3 py-1 text-[12px] font-semibold text-[#890D32]">
                    <span>
                      Matched {displayedItems.length} photo{displayedItems.length === 1 ? '' : 's'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelfieFilterIds(null)}
                      className="underline hover:no-underline"
                    >
                      Show all
                    </button>
                  </div>
                )}
              </div>
              {notice && (
                <div className="flex items-center gap-2 rounded-full bg-white/95 px-3 py-1 text-[12px] font-medium text-slate-800 shadow-sm">
                  <span>{notice}</span>
                  <button
                    type="button"
                    aria-label="Dismiss message"
                    onClick={() => setNotice(null)}
                    className="text-slate-400 hover:text-slate-700"
                  >
                    <X size={13} />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        <TemplateComponent
          album={adapted.album}
          photos={adapted.photos}
          branding={adapted.branding}
          theme={adapted.theme}
          status={templateStatus}
          errorMessage={mediaError ?? undefined}
          favoriteIds={favoriteIds}
          disableBuiltInViewer={true}
          handlers={{
            onPhotoSelect: (photo) => {
              const targetIdx = displayedItems.findIndex((m) => m.id === photo.id);
              setLightboxIndex(targetIdx >= 0 ? targetIdx : 0);
            },
            onToggleFavorite: toggleFavoriteId,
            onDownloadAll:
              album.downloads_enabled && items.length > 0
                ? () => {
                    if (!zipBusy) void handleZipDownload();
                  }
                : undefined,
            onDownloadPhoto: album.downloads_enabled
              ? (photo) => {
                  const item = displayedItems.find((m) => m.id === photo.id);
                  const url = item?.download_url || item?.content_url;
                  if (!url) return;
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = item.original_filename || 'photo.jpg';
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                }
              : undefined,
            onShareAlbum: () => {
              void handleShareAlbum();
            },
            onRetry: () => {
              void loadLookup();
            },
          }}
        />

        {hasMore && (
          <div className="flex justify-center py-6">
            <button
              type="button"
              disabled={mediaLoading}
              className="rounded-full border border-black/20 bg-white/90 px-6 py-2.5 text-xs font-bold text-slate-900 shadow-sm transition hover:bg-white"
              onClick={() => setQuery((prev) => ({ ...prev, page: (prev.page ?? 1) + 1 }))}
            >
              {mediaLoading ? 'Loading…' : `Load more (${items.length} of ${total})`}
            </button>
          </div>
        )}

        <FaceScanModal
          open={selfieOpen}
          busy={selfieBusy}
          accentColor={themeVars.accent}
          error={selfieError}
          onClose={() => {
            if (!selfieBusy) setSelfieOpen(false);
          }}
          onSubmitSelfie={handleSelfieUpload}
        />

        <MediaLightboxModal
          items={displayedItems}
          index={lightboxIndex}
          downloadsEnabled={album.downloads_enabled}
          canDelete={false}
          onClose={() => setLightboxIndex(null)}
          onChangeIndex={(next) => setLightboxIndex(next)}
        />
      </div>
    );
  }

  if (viewStage === 'cover') {
    return (
      <div className="fixed inset-0 z-40">
        <GuestExperienceView
          design={guestDesign}
          albumTitle={album.title}
          eventDate={album.event_date}
          coverImageUrl={coverImageUrl}
          logoImageUrl={logoImageUrl}
          previewPhotos={imageItems.slice(0, 12).map((m) => ({
            id: m.id,
            url: m.preview_url || m.thumbnail_url,
            alt: m.original_filename,
          }))}
          mode="cover"
          onExploreGallery={() => setViewStage('gallery')}
        />
      </div>
    );
  }

  return (
    <div
      className={`fg-studio fg-gal-page min-h-screen overflow-x-hidden ${album.downloads_enabled && activeSelected.length > 0 ? 'pb-24 sm:pb-8' : ''}`}
      data-gallery-layout={guestDesign.gallery_layout}
      style={{
        backgroundColor: themeVars.bg,
        color: themeVars.text,
        '--bg': themeVars.bg,
        '--panel': themeVars.surface,
        '--surface': themeVars.surface,
        '--text': themeVars.text,
        '--accent': themeVars.accent,
        '--onAccent': onAccentColor(themeVars.accent),
        '--maroon': themeVars.accent,
        '--maroon-d': themeVars.accent,
        '--muted': `color-mix(in srgb, ${themeVars.text} 68%, transparent)`,
        '--line': `color-mix(in srgb, ${themeVars.text} 16%, transparent)`,
        '--blush': `color-mix(in srgb, ${themeVars.accent} 10%, ${themeVars.surface})`,
        '--tf': fontCfg.family,
        '--tw': String(fontCfg.weight),
        '--ti': fontCfg.italic ? 'italic' : 'normal',
      } as React.CSSProperties}
    >
      <header
        className="fg-nav sticky top-0 z-30 border-b backdrop-blur-md"
        style={{ backgroundColor: themeVars.surface, borderColor: 'var(--line)' }}
      >
        <div className="fg-wrap flex min-h-[60px] items-center justify-between gap-2 py-2 sm:min-h-[64px] sm:gap-3">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setViewStage('cover')}
              className="fg-btn flex min-h-[40px] shrink-0 items-center !px-2.5 !py-1.5 !text-[12px] sm:!px-3"
              style={{
                background: 'var(--blush)',
                color: 'var(--text)',
                borderColor: 'var(--line)',
              }}
            >
              &larr; Cover
            </button>
            {studioBrandName || logoImageUrl ? (
              <span className="flex min-w-0 items-center gap-2">
                {logoImageUrl && (
                  <img
                    src={logoImageUrl}
                    alt={studioBrandName ?? 'Studio'}
                    className="h-7 w-auto max-w-[100px] shrink-0 object-contain"
                  />
                )}
                {studioBrandName && (
                  <span
                    className="truncate text-[14px] font-bold tracking-tight"
                    style={{ fontFamily: fontCfg.family, color: 'var(--text)' }}
                  >
                    {studioBrandName}
                  </span>
                )}
              </span>
            ) : (
              <Link to="/" className="fg-logo shrink-0">
                FLUX<b>GET</b>
              </Link>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {album.upload_enabled && (
              <label
                aria-label="Upload photos"
                className="fg-btn flex min-h-[40px] cursor-pointer items-center gap-1.5 !px-2.5 !py-1.5 !text-[12.5px] sm:!px-3.5 sm:!text-[13px]"
              >
                <Upload size={14} aria-hidden="true" />
                <span className="hidden xs:inline sm:inline">
                  {uploadBusy ? `${uploadPct}%` : 'Upload'}
                </span>
                <input
                  type="file"
                  multiple
                  accept="image/*,video/*"
                  className="hidden"
                  disabled={uploadBusy}
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = '';
                    void handleGuestUploadFiles(files);
                  }}
                />
              </label>
            )}
            {album.face_search_enabled && (
              <button
                type="button"
                className="fg-btn flex min-h-[40px] items-center gap-1.5 !px-3 !py-1.5 !text-[12.5px] sm:!px-3.5 sm:!text-[13px]"
                onClick={() => {
                  setSelfieError(null);
                  setSelfieOpen(true);
                }}
              >
                <Camera size={15} aria-hidden="true" />
                <span className="sm:hidden">Find me</span>
                <span className="hidden sm:inline">Find my photos</span>
              </button>
            )}
            {album.downloads_enabled && items.length > 0 && (
              <button
                type="button"
                disabled={zipBusy}
                className="fg-btn pri flex min-h-[40px] items-center gap-1.5 !px-3 !py-1.5 !text-[12.5px] sm:!px-4 sm:!text-[13px]"
                onClick={() =>
                  void handleZipDownload(activeSelected.length > 0 ? activeSelected : undefined)
                }
              >
                <Download size={14} aria-hidden="true" />
                {zipBusy ? (
                  <span>ZIP…</span>
                ) : (
                  <>
                    <span className="sm:hidden">
                      {activeSelected.length > 0 ? `ZIP (${activeSelected.length})` : 'All ZIP'}
                    </span>
                    <span className="hidden sm:inline">
                      {activeSelected.length > 0 ? `Download (${activeSelected.length}) ZIP` : 'Download All ZIP'}
                    </span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="fg-wrap grid grid-cols-1 gap-5 py-5 sm:gap-6 sm:py-8 [&>*]:min-w-0">
        <section
          className={`grid gap-3 border-b pb-5 ${headerAlign === 'center' ? 'text-center' : 'text-left'}`}
          style={{ borderColor: 'var(--line)' }}
        >
          <div className={`flex flex-wrap items-start gap-3 sm:gap-4 ${headerAlign === 'center' ? 'flex-col items-center' : 'justify-between'}`}>
            <div className={`min-w-0 flex-1 ${headerAlign === 'center' ? 'max-w-2xl' : ''}`}>
              <span className="fg-eyebrow !mb-1 capitalize" style={{ color: 'var(--accent)' }}>
                {album.event_type} album
              </span>
              <h1
                className="!m-0 break-words !text-[26px] sm:!text-[36px]"
                style={{
                  color: 'var(--text)',
                  fontFamily: fontCfg.family,
                  fontWeight: fontCfg.weight,
                  fontStyle: fontCfg.italic ? 'italic' : 'normal',
                }}
              >
                {album.title}
              </h1>
              <div
                className={`mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] ${headerAlign === 'center' ? 'justify-center' : ''}`}
                style={{ color: 'var(--muted)' }}
              >
                <span className="inline-flex items-center gap-1">
                  <Calendar size={13} aria-hidden="true" />
                  {album.event_date}
                </span>
                {album.location && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin size={13} aria-hidden="true" />
                    {album.location}
                  </span>
                )}
                <span>
                  {album.image_count} photos · {album.video_count} videos (
                  {sizeOf(album.total_bytes / (1024 * 1024))})
                </span>
              </div>
              {guestDesign.welcome_heading.trim() && (
                <p
                  className="mt-3 mb-0 text-[18px] font-semibold"
                  style={{ fontFamily: fontCfg.family, color: 'var(--text)' }}
                >
                  {guestDesign.welcome_heading.trim()}
                </p>
              )}
              {(guestDesign.welcome_description.trim() || album.description) && (
                <p className="mt-1.5 mb-0 text-[14px]" style={{ color: 'var(--muted)' }}>
                  {guestDesign.welcome_description.trim() || album.description}
                </p>
              )}
              <div
                className={`mt-4 h-[2px] w-10 ${headerAlign === 'center' ? 'mx-auto' : ''}`}
                style={{ backgroundColor: 'var(--accent)' }}
                aria-hidden="true"
              />
            </div>

            {album.face_search_enabled && (
              <button
                type="button"
                onClick={() => {
                  setSelfieError(null);
                  setSelfieOpen(true);
                }}
                className="fg-btn flex min-h-[44px] w-full items-center justify-center gap-2 !rounded-2xl !text-[13.5px] sm:w-auto"
                style={{ background: 'var(--blush)', borderColor: 'var(--line)', color: 'var(--accent)' }}
              >
                <ScanFace size={16} aria-hidden="true" />
                Scan face with camera to find your photos
              </button>
            )}

            {!album.downloads_enabled && (
              <span className="fg-studio-chip">View-only gallery (downloads disabled)</span>
            )}
          </div>

          {selfieFilterIds !== null && (
            <div
              className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border px-4 py-3 text-[13px]"
              style={{ background: '#F6F1F2', borderColor: '#EEE6E9', color: '#790D32' }}
            >
              <span>
                Found <b>{displayedItems.length}</b> photo{displayedItems.length === 1 ? '' : 's'} matching your scan.{' '}
                {selfieDisclaimer}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="fg-btn !min-h-[36px] !px-3 !py-1 !text-[12px]"
                  onClick={() => {
                    setSelfieError(null);
                    setSelfieOpen(true);
                  }}
                >
                  Scan again
                </button>
                <button
                  type="button"
                  className="fg-btn pri !min-h-[36px] !px-3 !py-1 !text-[12px]"
                  onClick={() => setSelfieFilterIds(null)}
                >
                  Show all media
                </button>
              </div>
            </div>
          )}

          {notice && (
            <div
              role="alert"
              className="rounded-xl px-3.5 py-2 text-[13px] font-semibold text-rose-800"
              style={{ background: '#fff1f2' }}
            >
              {notice}
            </div>
          )}
        </section>

        <section className="grid gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              {album.downloads_enabled && displayedItems.length > 0 && (
                <button
                  type="button"
                  className="fg-btn flex min-h-[40px] items-center gap-1.5 !px-3.5 !py-1.5 !text-[12.5px]"
                  onClick={toggleAll}
                >
                  {allSelected ? <CheckSquare size={14} aria-hidden="true" /> : <Square size={14} aria-hidden="true" />}
                  {allSelected ? 'Deselect all' : 'Select all'}
                </button>
              )}
              <span className="text-[13px] font-semibold" style={{ color: 'var(--muted)' }}>
                {displayedItems.length} of {total} shown
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-52">
                <Search
                  size={14}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                  style={{ color: 'var(--muted)' }}
                />
                <input
                  aria-label="Search gallery"
                  className="fg-studio-input !min-h-[42px] w-full !pl-8 !py-1 text-[16px] sm:text-[13px]"
                  placeholder="Search filename…"
                  value={query.q ?? ''}
                  onChange={(e) => setQuery((prev) => ({ ...prev, q: e.target.value, page: 1 }))}
                />
              </div>

              <div className="flex w-full gap-2 sm:w-auto">
                <select
                  aria-label="Filter media"
                  className="fg-studio-input min-w-0 flex-1 !min-h-[42px] !py-1 text-[14px] sm:w-auto sm:flex-none sm:text-[12.5px]"
                  value={query.type ?? 'all'}
                  onChange={(e) => setQuery((prev) => ({ ...prev, type: e.target.value as 'all' | 'image' | 'video', page: 1 }))}
                >
                  <option value="all">All</option>
                  <option value="image">Photos</option>
                  <option value="video">Videos</option>
                </select>

                <select
                  aria-label="Sort gallery"
                  className="fg-studio-input min-w-0 flex-1 !min-h-[42px] !py-1 text-[14px] sm:w-auto sm:flex-none sm:text-[12.5px]"
                  value={query.sort ?? 'newest'}
                  onChange={(e) => setQuery((prev) => ({ ...prev, sort: e.target.value as 'newest' | 'oldest' | 'filename', page: 1 }))}
                >
                  <option value="newest">Newest</option>
                  <option value="oldest">Oldest</option>
                  <option value="filename">Name A–Z</option>
                </select>
              </div>
            </div>
          </div>

          {mediaError && (
            <div className="rounded-xl p-3 text-[13px] text-rose-800" style={{ background: '#fff1f2' }}>
              {mediaError}
            </div>
          )}

          {mediaLoading && items.length === 0 ? (
            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4">
              {Array.from({ length: 8 }).map((_, idx) => (
                <div
                  key={idx}
                  className="aspect-[4/3] animate-pulse rounded-2xl border"
                  style={{ borderColor: 'var(--line)', background: 'var(--blush)' }}
                />
              ))}
            </div>
          ) : displayedItems.length > 0 ? (
            <>
              <GuestGalleryGrid
                design={guestDesign}
                albumTitle={album.title}
                interactive={true}
                downloadsEnabled={album.downloads_enabled}
                onOpenItem={(idx) => setLightboxIndex(idx)}
                onToggleSelect={toggleSelect}
                items={displayedItems.map((item) => {
                  const isVideo = item.media_type === 'video' || item.mime_type.startsWith('video/');
                  return {
                    id: item.id,
                    url: item.preview_url || item.thumbnail_url || null,
                    fallbackUrl: item.content_url,
                    alt: item.original_filename,
                    isVideo,
                    durationLabel: isVideo ? formatDuration(item.video_duration_ms) : undefined,
                    isSelected: selectedIds.has(item.id),
                    downloadUrl: item.download_url,
                  };
                })}
              />

              {hasMore && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    disabled={mediaLoading}
                    className="fg-btn !px-6 !py-2"
                    onClick={() => setQuery((prev) => ({ ...prev, page: (prev.page ?? 1) + 1 }))}
                  >
                    {mediaLoading ? 'Loading…' : `Load more (${items.length} of ${total})`}
                  </button>
                </div>
              )}
            </>
          ) : selfieFilterIds !== null ? (
            <div
              className="mx-auto grid max-w-md justify-items-center gap-3 rounded-2xl border p-8 text-center"
              style={{
                borderColor: 'var(--line)',
                background: themeVars.surface,
                color: themeVars.text,
              }}
            >
              <div
                className="grid h-12 w-12 place-items-center rounded-full"
                style={{ background: 'var(--blush)', color: 'var(--accent)' }}
              >
                <ScanFace size={22} aria-hidden="true" />
              </div>
              <div className="text-[15px] font-bold" style={{ color: 'var(--text)' }}>
                No matching photos found
              </div>
              <p className="m-0 text-[13px]" style={{ color: 'var(--muted)' }}>
                Try scanning again in even front light without sunglasses, or view the full event gallery.
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                <button
                  type="button"
                  className="fg-btn pri flex min-h-[42px] items-center gap-1.5 !px-4 !text-[13px]"
                  onClick={() => {
                    setSelfieError(null);
                    setSelfieOpen(true);
                  }}
                >
                  <Camera size={14} aria-hidden="true" />
                  Try another scan
                </button>
                <button
                  type="button"
                  className="fg-btn min-h-[42px] !px-4 !text-[13px]"
                  onClick={() => setSelfieFilterIds(null)}
                >
                  Show all photos
                </button>
              </div>
            </div>
          ) : (
            <p className="py-12 text-center text-[14px]" style={{ color: 'var(--muted)' }}>
              No photos or videos match this filter yet.
            </p>
          )}
        </section>
      </main>

      {album.downloads_enabled && activeSelected.length > 0 && (
        <div
          className="fixed inset-x-3 bottom-3 z-30 flex items-center justify-between gap-2 rounded-2xl border px-4 py-2.5 shadow-xl backdrop-blur-md sm:hidden"
          style={{
            backgroundColor: themeVars.surface,
            color: themeVars.text,
            borderColor: 'var(--line)',
            marginBottom: 'env(safe-area-inset-bottom, 0px)',
          }}
        >
          <div className="flex items-center gap-2">
            <span className="text-[13.5px] font-bold" style={{ color: 'var(--maroon)' }}>
              {activeSelected.length} selected
            </span>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="grid h-8 w-8 place-items-center rounded-full bg-[var(--blush)] text-[var(--maroon)]"
              aria-label="Clear selection"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
          <button
            type="button"
            disabled={zipBusy}
            onClick={() => void handleZipDownload(activeSelected)}
            className="fg-btn pri flex min-h-[42px] items-center gap-1.5 !px-4 !text-[13px]"
          >
            <Download size={14} aria-hidden="true" />
            {zipBusy ? 'Preparing…' : `Download (${activeSelected.length})`}
          </button>
        </div>
      )}

      <FaceScanModal
        open={selfieOpen}
        busy={selfieBusy}
        accentColor={themeVars.accent}
        error={selfieError}
        onClose={() => {
          if (!selfieBusy) setSelfieOpen(false);
        }}
        onSubmitSelfie={handleSelfieUpload}
      />

      <MediaLightboxModal
        items={displayedItems}
        index={lightboxIndex}
        downloadsEnabled={album.downloads_enabled}
        canDelete={false}
        onClose={() => setLightboxIndex(null)}
        onChangeIndex={(next) => setLightboxIndex(next)}
      />
    </div>
  );
}
