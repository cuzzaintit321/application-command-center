# Contributing

Thank you for your interest in **Application Command Center**.

> **Licensing note:** Original repository material is proprietary (`All rights reserved` — see [LICENSE](LICENSE)). Submitting issues, bug reports, or proposed changes does not alter the repository's copyright or grant an open-source license. Commercial or external redistribution inquiries should go through [jasonpauledwards.com](https://jasonpauledwards.com/).

## Development Principles

- **Zero-build browser compatibility:** The application must run directly via `python3 -m http.server 8000 --bind 127.0.0.1` or static hosting without requiring a bundler or `npm install` at runtime.
- **Shared pure domain logic:** Put pure validation, sanitization, deduplication, reminder, and CSV logic in `src/tracker-core.js` using zero-dependency UMD exports (`AccCore` global + CommonJS `module.exports`) so the exact same code runs in the browser and in Node unit tests.
- **No unsafe DOM sinks:** Do not introduce `innerHTML`, `outerHTML`, `dangerouslySetInnerHTML`, `document.write`, `eval`, or unvalidated `href` bindings.
- **Accessibility:** Maintain semantic landmarks (`<main>`, `<header>`, `<nav>`), visible `:focus-visible` indicators, `role="dialog"` / `aria-modal="true"` / `Escape` support on modals, and WCAG AA text contrast.

## Local Setup & Verification

1. Clone the repository and create a branch from `main`.
2. Serve the app locally with Python:
   ```bash
   python3 -m http.server 8000 --bind 127.0.0.1
   ```
3. Run syntax checks and all automated unit, security, and HTML invariant tests (requires Node.js 22+):
   ```bash
   node --check src/tracker-core.js
   node --test tests/*.test.js
   ```
4. If updating inline JSX inside `index.html`, ensure it parses cleanly under Babel 7 (`@babel/parser@7`) as checked by [`.github/workflows/validate.yml`](.github/workflows/validate.yml).

## Pull Request Checklist

- [ ] Pure logic updates in `src/tracker-core.js` include corresponding tests in `tests/`.
- [ ] All `node --test tests/*.test.js` assertions pass with zero skipped tests.
- [ ] No secrets, personal Firebase project credentials, or sample PII are committed.
- [ ] Documentation (`README.md`, `docs/ARCHITECTURE.md`, `CHANGELOG.md`) stays accurate.
