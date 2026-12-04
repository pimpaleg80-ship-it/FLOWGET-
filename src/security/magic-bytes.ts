export const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'image/gif',
]);

export const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
]);

export const ALLOWED_MEDIA_MIMES = new Set([
  ...ALLOWED_IMAGE_MIMES,
  ...ALLOWED_VIDEO_MIMES,
]);

const MP4_BRANDS = new Set([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'avc1',
  'M4V ',
  'mmp4',
  'dash',
  'f4v ',
]);

export type MediaCategory = 'image' | 'video' | 'other';

export function mediaCategoryForMime(mime: string): MediaCategory {
  const lower = mime.toLowerCase();
  if (ALLOWED_IMAGE_MIMES.has(lower) || lower.startsWith('image/')) return 'image';
  if (ALLOWED_VIDEO_MIMES.has(lower) || lower.startsWith('video/')) return 'video';
  return 'other';
}

export function detectImageMime(buf: Buffer): string | null {
  const detected = detectMediaMime(buf);
  return detected && ALLOWED_IMAGE_MIMES.has(detected) ? detected : null;
}

export function detectMediaMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // GIF87a / GIF89a
  const head6 = buf.subarray(0, 6).toString('ascii');
  if (head6 === 'GIF87a' || head6 === 'GIF89a') {
    return 'image/gif';
  }
  // WebP: RIFF....WEBP
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  // EBML / WebM
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return 'video/webm';
  }
  // ISO BMFF container (HEIC / HEIF / MOV / MP4): ....ftyp<brand>
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii');
    if (brand === 'heic' || brand === 'heix' || brand === 'hevc' || brand === 'hevx') return 'image/heic';
    if (brand === 'mif1' || brand === 'msf1') return 'image/heif';
    if (brand === 'qt  ') return 'video/quicktime';
    if (MP4_BRANDS.has(brand) || brand.startsWith('mp4') || brand.startsWith('isom')) return 'video/mp4';
  }
  return null;
}

export function isMatchingDeclaredMime(declared: string, detected: string | null): boolean {
  if (!detected) return false;
  const dec = declared.toLowerCase();
  if (dec === detected) return true;
  if (dec === 'image/jpg' && detected === 'image/jpeg') return true;
  // Cameras/browsers often tag HEIF and HEIC interchangeably.
  if ((dec === 'image/heic' || dec === 'image/heif') && (detected === 'image/heic' || detected === 'image/heif')) {
    return true;
  }
  // Some browsers tag .mov or .mp4 generically inside ISO BMFF family.
  if ((dec === 'video/mp4' || dec === 'video/quicktime') && (detected === 'video/mp4' || detected === 'video/quicktime')) {
    return true;
  }
  return false;
}
