# FLUXGET Camera-to-Cloud — Release Checklist

## Automated & Build Gates
- [x] `npm run typecheck` passed (0 errors)
- [x] `npm run typecheck:web` passed (0 errors)
- [x] `npm run lint` passed (0 errors)
- [x] `npm run build:web` passed (`dist/` built cleanly)
- [x] `npm test` passed (**11/11 tests across 6 suites**, 0 failures)
- [x] `npm run demo:camera-cloud` passed (real TCP PASV FTP → 3 MiB chunked upload → SHA-256 dedup → gallery)
- [x] Playwright desktop (`1440×900`) & mobile (`390×844`) QA passed (4 `.webp` assets loaded, 22 cards, drawer, wizard, zero horizontal overflow)
- [x] Frontend bundle scan (`dist/assets/*.js`) confirmed 0 occurrences of `SERVICE_ROLE`, `SUPABASE_SERVICE`, or `ftp_password_hash`

## Pre-Production / Operator Steps Remaining
- [ ] Apply `migrations/postgres/007_camera_to_cloud.sql` to production Supabase (auto-applies on server boot when `SKIP_DB_MIGRATE` is not `true`)
- [ ] Re-run `npm audit --omit=dev` on a network with npm registry access (blocked by `socket hang up` during this run)
- [ ] Execute physical camera verification on target Canon, Sony, Nikon (`Z9`/`Z8`/`Z6III`), and Fujifilm (`FT-XH`) bodies before marketing as `Tested`
