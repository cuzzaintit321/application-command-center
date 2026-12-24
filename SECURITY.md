# Security Policy

## Scope and Architecture

Application Command Center is a client-side web application (`index.html` and `src/tracker-core.js`) that runs entirely in the user's browser with two storage modes:

- **Local Demo Mode:** Stores application data and preferences in the browser's `localStorage` for that origin and browser profile.
- **Firebase Cloud Mode:** Authenticates via Google Sign-In and stores records in Cloud Firestore under `/users/{userId}/applications/{appId}` and `/users/{userId}/settings/preferences`.

Because the application runs in the browser without a custom backend server, security relies on strict client-side input/output hardening and user-deployed Firestore Security Rules.

## Implemented Client-Side Protections

- **External URL Sanitization:** Job posting URLs are validated with `sanitizeExternalUrl` (`src/tracker-core.js`) to permit only `http:` and `https:` URLs without embedded credentials or control characters. Dangerous schemes (`javascript:`, `data:`, `vbscript:`, `file:`) are rejected on entry, stripped on CSV import, and never rendered as clickable links. Outbound links use `target="_blank" rel="noopener noreferrer"`.
- **CSV Export Formula Injection Neutralization:** `neutralizeCsvFormula` / `escapeCsvCell` prefix cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` (including leading spaces before formula prefixes) with `'` so exported backups do not execute formulas when opened in spreadsheet software.
- **Bounded CSV Import & Prototype Pollution Protection:** Imports enforce a 2 MB file size cap, a 2,000-row cap, strict RFC 4180 quote validation, BOM stripping, `Object.create(null)` header maps, `__proto__`/`constructor`/`prototype` key filtering during JSON parsing, calendar date validation, and Firestore-safe record ID sanitization.
- **Firebase Config Validation:** `validateFirebaseConfig` strictly validates `apiKey`, `authDomain`, `projectId`, and `appId` strings, allows only expected optional Firebase config fields, validates HTTPS `databaseURL` values, and strips unknown keys.
- **DOM & Script Integrity:** Zero unsafe DOM sinks (`innerHTML`, `dangerouslySetInnerHTML`, `document.write`, `eval`, `new Function`) are used. Pinned CDN dependencies from `unpkg.com` and `gstatic.com` carry SHA-384 Subresource Integrity (`integrity`) attributes and `crossorigin="anonymous"`. A `Content-Security-Policy` meta policy restricts `object-src`, `base-uri`, and `form-action`, paired with `referrer` policy `strict-origin-when-cross-origin`.

## Cloud Deployment Recommendations

1. **Always Deploy Per-User Firestore Rules:** Pasting a Firebase Web Config in the UI only initializes the client SDK. Publish the per-user rules shown in `README.md` and the in-app Firebase Setup dialog before storing data in Firestore.
2. **Use HTTPS & Restrict Authorized Domains:** Host public deployments over HTTPS and list only trusted hostnames in Firebase **Authentication → Settings → Authorized domains**.
3. **HTTP Response Headers:** When serving behind Nginx, Caddy, Cloudflare, or another reverse proxy, also send HTTP security headers that cannot be enforced via `<meta>` tags, such as `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'; ...`, `X-Content-Type-Options: nosniff`, and `Strict-Transport-Security`.

## Reporting a Vulnerability

Please do **not** open public GitHub issues with exploit payloads or private account details.

To report a security issue privately, contact the copyright holder via [jasonpauledwards.com](https://jasonpauledwards.com/) or use GitHub's private vulnerability reporting if enabled on the repository. Include:

- A clear description of the vulnerability and affected file/function.
- Minimal reproduction steps or proof-of-concept.
- Potential impact under Local Demo Mode and/or Firebase Cloud Mode.
