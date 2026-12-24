'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../src/tracker-core.js');

const ROOT_DIR = path.resolve(__dirname, '..');
const HTML_PATH = path.join(ROOT_DIR, 'index.html');
const CORE_PATH = path.join(ROOT_DIR, 'src', 'tracker-core.js');

const html = fs.readFileSync(HTML_PATH, 'utf8');
const coreSource = fs.readFileSync(CORE_PATH, 'utf8');

test('index.html preserves required HTML metadata, SEO tags, and security CSP meta', () => {
  assert.match(html, /<html\s+lang="en"/i);
  assert.match(html, /<meta\s+name="viewport"/i);
  assert.match(html, /<meta\s+name="description"\s+content="[^"]+"/i);
  assert.match(html, /<meta\s+name="referrer"\s+content="strict-origin-when-cross-origin"/i);
  assert.match(html, /<title>[^<]+<\/title>/i);
  assert.match(html, /<link\s+rel="icon"/i);

  const cspMatch = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  assert.ok(cspMatch, 'CSP meta tag must exist');
  const csp = cspMatch[1];
  assert.ok(!/frame-ancestors/i.test(csp), 'frame-ancestors must not be placed in meta CSP');
  assert.match(csp, /object-src\s+'none'/i);
  assert.match(csp, /base-uri\s+'self'/i);
  assert.match(csp, /form-action\s+'self'/i);
});

test('CDN script tags use pinned versions, SRI where CORS allows, and avoid Tailwind CORS breakage', () => {
  assert.match(html, /<script\s+src="https:\/\/cdn\.tailwindcss\.com\/3\.4\.17"><\/script>/);
  assert.ok(
    !/cdn\.tailwindcss\.com[^>]*(crossorigin|integrity)/i.test(html),
    'Tailwind CDN omits ACAO header and must not carry crossorigin/integrity'
  );

  const sriScripts = [
    'react@18.3.1',
    'react-dom@18.3.1',
    '@babel/standalone@7.26.10',
    'firebase-app-compat.js',
    'firebase-auth-compat.js',
    'firebase-firestore-compat.js'
  ];

  for (const needle of sriScripts) {
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const tagRe = new RegExp(`<script\\s+[^>]*${escaped}[^>]*>`, 'i');
    const tag = html.match(tagRe);
    assert.ok(tag, `Missing script tag for ${needle}`);
    assert.match(tag[0], /integrity="sha384-[A-Za-z0-9+/=]+"/, `${needle} must include SHA-384 integrity`);
    assert.match(tag[0], /crossorigin="anonymous"/i, `${needle} must include crossorigin="anonymous"`);
  }

  assert.match(html, /<script\s+src="src\/tracker-core\.js"><\/script>/);
});

test('Application contains zero unsafe DOM injection sinks or unsafe target=_blank links', () => {
  const combined = html + '\n' + coreSource;
  assert.ok(!/\.innerHTML\b/.test(combined), 'innerHTML must not be used');
  assert.ok(!/\.outerHTML\b/.test(combined), 'outerHTML must not be used');
  assert.ok(!/dangerouslySetInnerHTML\b/.test(combined), 'dangerouslySetInnerHTML must not be used');
  assert.ok(!/\bdocument\.write\s*\(/.test(combined), 'document.write must not be used');
  assert.ok(!/\beval\s*\(/.test(combined), 'eval() must not be used');
  assert.ok(!/\bnew\s+Function\s*\(/.test(combined), 'new Function() must not be used');

  const targetBlankMatches = [...html.matchAll(/target="_blank"[\s\S]{0,120}/g)];
  assert.ok(targetBlankMatches.length >= 2);
  for (const m of targetBlankMatches) {
    assert.match(m[0], /rel="noopener noreferrer"/, 'target="_blank" links must include rel="noopener noreferrer"');
  }

  assert.ok(!/href=\{app\.postingUrl\}/.test(html), 'Raw unvalidated app.postingUrl must never be bound to href');
});

test('Accessibility landmarks, focus visibility, dialogs, and Escape handling are present', () => {
  assert.match(html, /href="#main-content"/);
  assert.match(html, /<main\s+id="main-content"/);
  assert.match(html, /:focus-visible\s*\{/);
  assert.match(html, /role="dialog"/);
  assert.match(html, /aria-modal="true"/);
  assert.match(html, /role="alert"/);
  assert.match(html, /useEscapeKey/);
});

test('Every Core helper referenced in index.html exists on src/tracker-core.js', () => {
  const destructureMatch = html.match(/const\s*\{([^{}]*)\}\s*=\s*Core;/);
  assert.ok(destructureMatch, 'index.html must destructure Core exports');
  const names = new Set(
    destructureMatch[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  for (const m of html.matchAll(/\bCore\.([A-Za-z0-9_]+)/g)) {
    names.add(m[1]);
  }

  assert.ok(names.size >= 15);
  for (const name of names) {
    assert.ok(Object.prototype.hasOwnProperty.call(Core, name), `Core.${name} is missing from src/tracker-core.js`);
  }
});
