# FLUXGET Camera-to-Cloud — Framer Motion & Animation Audit

## 1. Motion Architecture
- Wrapped `CameraToCloudPage` in `<MotionConfig reducedMotion="user">` from `framer-motion`.
- Uses GPU-composited `transform` and `opacity` properties (no layout-thrashing width/height animations except the lightweight mobile wizard progress bar).

## 2. Audited Sequences
1. **Hero Camera (`CameraHeroDemo.tsx`)**:
   - Continuous subtle float (`y: -7px`, `rotate: -0.6°..0.8°`) inside an `overflow-hidden` container with `loading="eager"` on `camera-hero.webp`.
   - Desktop pointer parallax (`spring` stiffness `120`, damping `18`), automatically disabled when `useReducedMotion()` is true.
2. **Photo Transfer Sequence**:
   - Synchronized states: `flash` (`AnimatePresence` shutter pulse) → `transferring` (`motion.div` gliding thumbnail along the curved SVG path + SVG `<animateMotion>` particles) → `delivered` (gallery thumbnail highlight + `Delivered` badge + `Photo delivered` status).
   - Interactive `See how it works` and `Replay` buttons trigger the 100% frontend demo sequence cleanly.
3. **Camera Cards & Drawer (`CameraGallerySection.tsx`)**:
   - Restrained hover lift (`y: -3px`) on camera cards.
   - Smooth `AnimatePresence` fade + slide for desktop side drawer and mobile bottom sheet.
4. **Reduced Motion (`prefers-reduced-motion: reduce`)**:
   - Verified in Playwright (`reducedMotion: 'reduce'`): floating/parallax/particle animations are suppressed, and `See how it works` transitions cleanly without motion sickness triggers.
