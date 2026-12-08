import os from 'node:os';
import sharp from 'sharp';

const DEFAULT_MAX_INPUT_PIXELS = 100_000_000; // 100 MP decompression-bomb guard
const WEBP_EFFORT = 2;

// Bound libvips cache and per-job thread pool so concurrent batch workers stay low-memory on serverless/VPS.
sharp.cache({ memory: 32, files: 0, items: 16 });
sharp.concurrency(Math.min(4, Math.max(1, Math.floor(os.cpus().length / 2) || 2)));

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

async function encodeWebpFromRaw(
  rawData: Buffer,
  rawInfo: { width: number; height: number; channels: 1 | 2 | 3 | 4 },
  maxDimension: number | null,
  quality: number,
  filename: string,
): Promise<SharpVariantOutput> {
  let pipeline = sharp(rawData, { raw: rawInfo });
  if (maxDimension !== null && (rawInfo.width > maxDimension || rawInfo.height > maxDimension)) {
    pipeline = pipeline.resize({
      width: maxDimension,
      height: maxDimension,
      fit: 'inside',
      withoutEnlargement: true,
    });
  }
  const { data, info } = await pipeline.webp({ quality, effort: WEBP_EFFORT }).toBuffer({ resolveWithObject: true });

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
  const probe = sharp(inputBuffer, { limitInputPixels: maxInputPixels, failOn: 'none' });
  const meta = await probe.metadata();
  const base = deterministicBase(originalFilename, photoId);

  // Decode original image ONCE into oriented sRGB pixels capped at 2000px, then derive all 3 WebP variants from RAM.
  const baseLarge = await sharp(inputBuffer, { limitInputPixels: maxInputPixels, failOn: 'none' })
    .rotate()
    .toColorspace('srgb')
    .resize({
      width: 2000,
      height: 2000,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const rawInfo = {
    width: baseLarge.info.width,
    height: baseLarge.info.height,
    channels: baseLarge.info.channels as 1 | 2 | 3 | 4,
  };

  const [thumbnail, preview, largePreview] = await Promise.all([
    encodeWebpFromRaw(baseLarge.data, rawInfo, 400, 78, `${base}_thumb_400.webp`),
    encodeWebpFromRaw(baseLarge.data, rawInfo, 1200, 80, `${base}_preview_1200.webp`),
    encodeWebpFromRaw(baseLarge.data, rawInfo, null, 84, `${base}_large_2000.webp`),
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
