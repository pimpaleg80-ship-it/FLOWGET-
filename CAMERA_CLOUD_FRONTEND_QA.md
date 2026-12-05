# FLUXGET Camera-to-Cloud — Frontend QA Report

## 1. Issues Discovered & Fixed
1. **Website Theme Variables Missing on Direct Navigation (High — Fixed)**
   - `CameraToCloudPage.tsx` referenced `--bg`, `--maroon`, `--blush`, `--line`, `--muted`, `fg-nav`, and `fg-btn` without importing `features/fluxget/site/site.css` or wrapping in `.fg-site`.
   - **Fix**: Imported `../../site/site.css`, wrapped `CameraToCloudPage` in `<div className="fg-site">`, added `<SiteFooter />`, and added a `Camera-to-Cloud` link to `SiteNav.tsx`.
2. **Framer Motion Not Installed / Missing Reduced-Motion Config (High — Fixed)**
   - `framer-motion` was not in `package.json`, and animations relied on custom CSS classes rather than `MotionConfig`, `AnimatePresence`, and `useReducedMotion`.
   - **Fix**: Installed `framer-motion`, wrapped the page in `<MotionConfig reducedMotion="user">`, and upgraded `CameraHeroDemo`, `CameraGallerySection`, and `CameraWizardModal`.
3. **Unnecessary Local Bridge Polling When Idle (Medium — Fixed)**
   - `CameraToCloudPage` previously polled `http://127.0.0.1:47821/status` even when no camera was registered and the wizard was closed.
   - **Fix**: Guarded local Bridge polling so it runs only when `wizardOpen || activeCams.length > 0`.
4. **Missing Escape Key Handlers on Overlays (Medium — Fixed)**
   - Added `Escape` key listeners to close the Camera Details drawer/bottom sheet, `CameraWizardModal`, Help modal, Rename modal, and Change Event modal.

## 2. Camera Cards Verified (22/22)
- `All Cameras (22)`: 22 rendered cards verified via Playwright.
- `Canon (7)`: 7 cards (`EOS R1`, `EOS R3`, `EOS R5`, `EOS R5 Mark II`, `EOS R6`, `EOS R6 Mark II`, `EOS-1D X Mark III`).
- `Sony (8)`: 8 cards (`Alpha 1`, `Alpha 1 II`, `Alpha 9 II`, `Alpha 9 III`, `Alpha 7 IV`, `Alpha 7R V`, `Alpha 7S III`, `Alpha 7C II`).
- `Nikon (5)`: 5 cards (`Z9`, `Z8`, `Z6III`, `Z f`, `D6`).
- `Fujifilm (2)`: 2 cards (`X-H2S`, `X-H2`), both displaying `FT-XH File Transmitter Grip required`.
- Search, no-results state, clear search, details drawer, and `Connect This Camera` preselecting Step 2 (`Event`) verified via Playwright.
