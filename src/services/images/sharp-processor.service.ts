import sharp from 'sharp';

const DEFAULT_MAX_INPUT_PIXELS = 100_000_000; // 100 MP decompression-bomb guard

export interface SharpVariantOutput {
  buffer: Buffer;
  sizeBytes: number;
  width: number;
  height: number;
  filename: string;
}

export interface SharpProcessedSet {
  originalWidth: number;
  originalHeight: number;
  thumbnail: SharpVariantOutput;
  preview: SharpVariantOutput;
  largePreview: SharpVariantOutput;
}

function deterministicBase(originalFilename: string, photoId: string): string {
  const stem = originalFilename
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return `${stem || 'photo'}_${photoId.slice(0, 8)}`;
}

async function renderWebpVariant(
  inputBuffer: Buffer,
  maxDimension: number,
  quality: number,
  filename: string,
  limitInputPixels: number,
): Promise<SharpVariantOutput> {
  const { data, info } = await sharp(inputBuffer, { limitInputPixels, failOn: 'none' })
    .rotate() // Respect EXIF orientation before resizing
    .resize({
      width: maxDimension,
      height: maxDimension,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .toColorspace('srgb')
    .webp({ quality, effort: 4 })
    .toBuffer({ resolveWithObject: true });

  return {
    buffer: data,
    sizeBytes: data.length,
    width: info.width,
    height: info.height,
    filename,
  };
}

export async function processImageWithSharp(
  inputBuffer: Buffer,
  photoId: string,
  originalFilename: string,
  maxInputPixels = DEFAULT_MAX_INPUT_PIXELS,
): Promise<SharpProcessedSet> {
  const meta = await sharp(inputBuffer, { limitInputPixels: maxInputPixels, failOn: 'none' }).metadata();
  const base = deterministicBase(originalFilename, photoId);

  const [thumbnail, preview, largePreview] = await Promise.all([
    renderWebpVariant(inputBuffer, 400, 78, `${base}_thumb_400.webp`, maxInputPixels),
    renderWebpVariant(inputBuffer, 1200, 80, `${base}_preview_1200.webp`, maxInputPixels),
    renderWebpVariant(inputBuffer, 2000, 84, `${base}_large_2000.webp`, maxInputPixels),
  ]);

  const orientedWidth =
    meta.orientation && meta.orientation >= 5 && meta.orientation <= 8
      ? (meta.height ?? largePreview.height)
      : (meta.width ?? largePreview.width);
  const orientedHeight =
    meta.orientation && meta.orientation >= 5 && meta.orientation <= 8
      ? (meta.width ?? largePreview.width)
      : (meta.height ?? largePreview.height);

  return {
    originalWidth: orientedWidth,
    originalHeight: orientedHeight,
    thumbnail,
    preview,
    largePreview,
  };
}
