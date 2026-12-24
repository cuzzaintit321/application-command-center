# Architecture Overview

## Design Philosophy

Application Command Center is a **zero-build static web application**. Users can serve the repository directly via any static HTTP server (`python3 -m http.server 8000 --bind 127.0.0.1`, GitHub Pages, Nginx) or open `index.html` locally without installing Node dependencies or running a bundler.

To enable rigorous automated testing without introducing a build pipeline, pure domain, security, and CSV functions live in a zero-dependency UMD module (`src/tracker-core.js`), while React 18 UI components run in the browser via `<script type="text/babel">` in `index.html`.

```text
+-------------------------------------------------------------------+
| index.html (React 18 + Tailwind CSS + Babel Standalone UI)        |
|  - Landing / Auth Gate (Unconfigured, Firebase Auth, Local Demo)  |
|  - Reminders Dashboard & Status Pipeline                          |
|  - Search / Filter / Sort Table (Desktop) & Cards (Mobile)        |
|  - Accessible Modals (Form, CSV Import, Firebase Setup, Confirm)  |
+------------------------------+------------------------------------+
                               | window.AccCore (UMD)
                               v
+-------------------------------------------------------------------+
| src/tracker-core.js (Zero-Dependency Pure Logic & Security Layer) |
|  - URL Sanitization & Normalization (HTTP/HTTPS-only, tracking)   |
|  - Duplicate Detector (URL + Exact + Fuzzy Company/Role Synonyms) |
|  - RFC 4180 CSV Parser, Importer Planner & Formula Neutralizer    |
|  - Firebase Config & Application Record Validators                |
|  - Local Calendar Date Math, Reminders & Filtering/Sorting        |
+---------------+-----------------------------------+---------------+
                |                                   |
     Local Demo Mode                      Firebase Cloud Mode
                v                                   v
+-------------------------------+   +-------------------------------+
| Browser localStorage          |   | Firebase v10 Compat SDK       |
|  - acc_demo_applications_v1   |   |  - Google Auth (Popup/Redir.) |
|  - acc_demo_preferences_v1    |   |  - Cloud Firestore Realtime   |
|  - acc_explicit_demo_mode_v1  |   |    /users/{uid}/applications  |
+-------------------------------+   |    /users/{uid}/settings/pref |
                                    +-------------------------------+
```

## Runtime Modes & State Boundaries

The root `App` component operates in one of three explicit modes:

1. **`unconfigured`**: Initial state when neither Firebase configuration nor Local Demo Mode is enabled. Presents the onboarding gate.
2. **`demo`**: Explicitly chosen browser-only storage mode (`localStorage`). Never merges automatically into cloud storage.
3. **`firebase`**: Connected to a validated Firebase Web App configuration with Google Sign-In (`firebase.auth()`) and real-time Firestore listeners (`onSnapshot`).

**Strict No-Silent-Fallback Invariant:** Cloud authentication or Firestore permission/network errors are surfaced in an explicit alert banner (`role="alert"`). The application never silently falls back to `localStorage` when cloud mode is active.

## Data Model

### Application Record

| Field | Type | Validation / Rules |
| --- | --- | --- |
| `id` | `string` | Generated (`app_<uuid>`) or sanitized (`SAFE_ID_RE`, no `/`, `..`, or prototype keys) |
| `company` | `string` | Required, trimmed, max 240 chars |
| `jobTitle` | `string` | Required, trimmed, max 240 chars |
| `status` | `string` | One of `Saved`, `Applied`, `Assessment`, `Interview`, `Offer`, `Rejected`, `Withdrawn` |
| `postingUrl` | `string` | Optional, validated `http://` or `https://` URL (`<= 2048` chars, no credentials) |
| `salaryRange` | `string` | Optional, max 240 chars |
| `location` | `string` | Optional, max 240 chars |
| `applicationDate` | `string` | Optional `YYYY-MM-DD` validated calendar date (never auto-populated without user confirmation) |
| `deadline` | `string` | Optional `YYYY-MM-DD`; triggers alerts only while `status === 'Saved'` |
| `followUpDate` | `string` | Optional `YYYY-MM-DD`; cleared when marked followed up |
| `notes` | `string` | Optional, max 10,000 chars |
| `activityHistory` | `Array<Event>` | Capped at 500 events (`id`, `timestamp`, `type`, `detail`), deduplicated by `id` on CSV merge |
| `createdAt` / `updatedAt` | `string` | ISO-8601 UTC timestamps |

## Security & Reliability Controls

- **External Link Safety:** Posting URLs are checked with `sanitizeExternalUrl` before persistence and before rendering `<a href={safeUrl} target="_blank" rel="noopener noreferrer">`.
- **CSV Export Hardening:** `escapeCsvCell` runs `neutralizeCsvFormula` to prefix leading `=`, `+`, `-`, `@`, `\t`, and `\r` characters (and leading-space formula prefixes) with `'`.
- **CSV Import Hardening:** `parseAndPlanCsvImport` strips UTF-8 BOM, caps files at 2 MB and 2,000 rows, validates RFC 4180 quotes, uses `Object.create(null)` for headers, filters prototype keys via `safeJsonParse`, validates dates and IDs, strips non-HTTP(S) URLs, and detects DB/intra-CSV conflicts before committing.
- **Resource Lifecycle:** Auth state listeners (`unsubscribeAuthRef`) and Firestore snapshot listeners (`unsubscribeAppsRef`, `unsubscribePrefsRef`) are unsubscribed on unmount, sign-out, or Firebase project reconfiguration. Changing Firebase config deletes the old `firebase.app()` instance before re-initializing.

## Verification Pipeline

Automated validation runs via `node --test tests/*.test.js` and [`.github/workflows/validate.yml`](../.github/workflows/validate.yml):

- `tests/tracker-core.test.js`: Unit and security tests for URL sanitization/normalization, CSV formula neutralization, RFC 4180 parsing, CSV import bounds/prototype-pollution/conflict resolution, Firebase config schema validation, date rollover protection, duplicate matching, reminders, and storage error resilience.
- `tests/html-security.test.js`: Static security and accessibility invariant checks on `index.html` and `src/tracker-core.js`.
- CI additionally validates JS syntax (`node --check`), `@babel/parser` JSX parsing of `index.html`, and UMD browser global execution in `node:vm`.
