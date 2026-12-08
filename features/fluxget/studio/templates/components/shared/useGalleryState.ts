import { useMemo, useState } from 'react';
import type { GalleryTemplateProps } from '../../types/gallery';

export function useGalleryState(props: GalleryTemplateProps) {
  const [internalCategory, setInternalCategory] = useState<string>('All');
  const [internalFavs, setInternalFavs] = useState<string[]>([]);
  const [showFavoritesOnly, setShowFavoritesOnly] = useState(false);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  const activeCategory = props.activeCategory ?? internalCategory;
  const favoriteIds = props.favoriteIds ?? internalFavs;

  const handleCategoryChange = (cat: string) => {
    setShowFavoritesOnly(false);
    setInternalCategory(cat);
    props.handlers?.onCategoryChange?.(cat);
  };

  const handleToggleFavorite = (photoId: string) => {
    setInternalFavs((prev) =>
      prev.includes(photoId) ? prev.filter((id) => id !== photoId) : [...prev, photoId]
    );
    props.handlers?.onToggleFavorite?.(photoId);
  };

  const filteredPhotos = useMemo(() => {
    return props.photos.filter((p) => {
      if (showFavoritesOnly && !favoriteIds.includes(p.id)) return false;
      if (activeCategory !== 'All' && p.category !== activeCategory) return false;
      return true;
    });
  }, [props.photos, activeCategory, showFavoritesOnly, favoriteIds]);

  const coverPhoto = useMemo(
    () => props.photos.find((p) => p.id === props.album.coverPhotoId) ?? props.photos[0],
    [props.photos, props.album.coverPhotoId]
  );

  return {
    activeCategory,
    favoriteIds,
    showFavoritesOnly,
    setShowFavoritesOnly,
    viewerIndex: props.disableBuiltInViewer ? null : viewerIndex,
    setViewerIndex,
    filteredPhotos,
    coverPhoto,
    handleCategoryChange,
    handleToggleFavorite,
  };
}
