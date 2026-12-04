import type { StudioEvent, StudioMediaItem } from '../../shared/types/studio.ts';

function svgPlaceholderDataUrl(label: string, bg: string, accent: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 340">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0%" stop-color="${bg}"/><stop offset="100%" stop-color="${accent}" stop-opacity="0.25"/>` +
    `</linearGradient></defs>` +
    `<rect width="480" height="340" fill="${bg}"/>` +
    `<rect width="480" height="340" fill="url(#g)"/>` +
    `<circle cx="240" cy="148" r="44" fill="none" stroke="${accent}" stroke-width="3" opacity="0.8"/>` +
    `<rect x="196" y="124" width="88" height="48" rx="10" fill="none" stroke="${accent}" stroke-width="2" opacity="0.45"/>` +
    `<text x="240" y="228" text-anchor="middle" fill="#7a0c2e" font-family="Inter,sans-serif" font-size="16" font-weight="600">${label}</text>` +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function makeDemoItem(id: string, filename: string, byteSize: number, w: number, h: number, bg: string, accent: string): StudioMediaItem {
  const url = svgPlaceholderDataUrl(filename, bg, accent);
  return {
    id,
    original_filename: filename,
    mime_type: 'image/jpeg',
    media_type: 'image',
    byte_size: byteSize,
    width: w,
    height: h,
    video_duration_ms: null,
    status: 'ready',
    created_at: new Date().toISOString(),
    preview_url: url,
    thumbnail_url: url,
    content_url: url,
    download_url: url,
  };
}

export const DEMO_EVENTS: StudioEvent[] = [
  {
    id: 'demo-ev-1',
    name: 'Aarav & Diya Reception',
    title: 'Aarav & Diya Reception',
    event_type: 'wedding',
    event_date: '2026-12-20',
    location: 'Taj Lands End, Mumbai',
    description: 'Evening candid portraits, sangeet highlights, and family group shots.',
    access_mode: 'public',
    downloads_enabled: true,
    status: 'published',
    image_count: 4,
    video_count: 0,
    photo_count: 4,
    total_bytes: 18_120_000,
    face_search_enabled: false,
    share_status: 'active',
    qr_url: 'http://localhost:5173/album/demo-aarav-diya-9f81a2',
    qr_prefix: 'demo-aar',
  },
  {
    id: 'demo-ev-2',
    name: 'TechFest Annual Night',
    title: 'TechFest Annual Night',
    event_type: 'college',
    event_date: '2026-12-12',
    location: 'Main Auditorium',
    description: 'Stage performances and backstage portraits.',
    access_mode: 'public',
    downloads_enabled: true,
    status: 'draft',
    image_count: 2,
    video_count: 0,
    photo_count: 2,
    total_bytes: 7_110_000,
    face_search_enabled: false,
    share_status: 'none',
    qr_url: null,
    qr_prefix: null,
  },
];

export const DEMO_PHOTOS_BY_EVENT: Record<string, StudioMediaItem[]> = {
  'demo-ev-1': [
    makeDemoItem('dp-1', 'DSC_4012_couple.jpg', 4_820_000, 4000, 2667, '#fff0f6', '#7a0c2e'),
    makeDemoItem('dp-2', 'DSC_4029_stage.jpg', 5_140_000, 4000, 2667, '#fff8d6', '#ff5c9d'),
    makeDemoItem('dp-3', 'DSC_4051_family.jpg', 3_950_000, 3600, 2400, '#ffe8f2', '#7a0c2e'),
    makeDemoItem('dp-4', 'DSC_4088_toast.jpg', 4_210_000, 3840, 2560, '#fff0f6', '#ff5c9d'),
  ],
  'demo-ev-2': [
    makeDemoItem('dp-5', 'FEST_0104.jpg', 3_420_000, 3600, 2400, '#fff8d6', '#7a0c2e'),
    makeDemoItem('dp-6', 'FEST_0119.jpg', 3_690_000, 3600, 2400, '#fff0f6', '#ff5c9d'),
  ],
};
