# Changelog

All notable changes to this project are documented in this file.

## [Unreleased]

### Security
- Neutralize CSV export spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`, and leading-space variants) in `escapeCsvCell` / `neutralizeCsvFormula`.
- Harden external posting URL validation (`sanitizeExternalUrl`) to allow only `http:`/`https:` URLs without embedded credentials or control characters, strip unsafe URLs during CSV import, and use `rel="noopener noreferrer"` on external links.
- Add prototype-pollution filtering (`safeJsonParse`) on JSON parsing (`activityHistory`, Firebase config, `localStorage`), sanitize imported `id` values, detect unclosed/malformed CSV quotes, strip UTF-8 BOM, and validate ISO calendar dates without rollover.
- Enforce strict schema and field format validation on Firebase configuration (`validateFirebaseConfig`) with allow-listed keys.
- Pin CDN script dependencies (`react@18.3.1`, `react-dom@18.3.1`, `@babel/standalone@7.26.10`, `firebase@10.12.2`) with SHA-384 Subresource Integrity hashes and `crossorigin="anonymous"` (while preserving CORS-less `cdn.tailwindcss.com/3.4.17`).
- Add `<meta http-equiv="Content-Security-Policy">` and `<meta name="referrer" content="strict-origin-when-cross-origin" />`.

### Reliability & Accessibility
- Extract shared pure business logic into zero-dependency UMD module `src/tracker-core.js` while preserving zero-build static serving.
- Fix Firebase auth listener cleanup leak (`unsubscribeAuthRef`), support switching Firebase project configs cleanly without manual page reload, and guard all async persistence/clipboard operations against unhandled rejections.
- Add atomic batch persistence (`persistApplicationBatch`) for CSV imports, in-app accessible delete confirmation modal, loading indicator during initial auth check, and `localStorage` error handling.
- Add skip-to-content link, `<main>` landing/dashboard landmarks, `:focus-visible` outlines, `role="dialog"` / `aria-modal="true"` / `Escape` key handling on modals, `role="alert"` live regions, higher-contrast labels, Open Graph/Twitter metadata, and inline SVG favicon.

### Testing, CI & Documentation
- Add automated test suite (`tests/tracker-core.test.js`, `tests/html-security.test.js`) using built-in `node:test`.
- Expand `.github/workflows/validate.yml` to run syntax checks, unit/security/HTML tests, `@babel/parser` JSX parsing, and UMD VM verification.
- Add `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `docs/ARCHITECTURE.md`, and `.gitignore`; update `README.md`.

## [1.0.1] - 2026-12-14

- Bounded CSV imports (`2 MB` file cap, `2,000` row cap, `Object.create(null)` header map) and restricted external posting links to HTTP(S).
- Added GitHub Actions static HTML/JSX validation workflow (`.github/workflows/validate.yml`) and documented validation boundaries in `README.md`.

## [1.0.0] - 2026-10-25

- Initial release of Application Command Center (`index.html`, `README.md`, `LICENSE`, `assets/application-command-center-cover.jpg`).
