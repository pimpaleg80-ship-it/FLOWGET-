import type { GalleryPhoto, GalleryThemeConfig } from './types/gallery';
import { mergeTheme, themeToCssVars } from './config/defaults';

export function getRootStyle(
  defaultTheme: GalleryThemeConfig,
  override?: Partial<GalleryThemeConfig>
) {
  const resolved = mergeTheme(defaultTheme, override);
  return {
    theme: resolved,
    style: themeToCssVars(resolved) as React.CSSProperties,
  };
}

export function groupByChapter(photos: GalleryPhoto[]): Array<{ chapter: string; items: GalleryPhoto[] }> {
  const map = new Map<string, GalleryPhoto[]>();
  for (const p of photos) {
    const key = p.chapter ?? p.category;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(p);
  }
  return Array.from(map.entries()).map(([chapter, items]) => ({ chapter, items }));
}
