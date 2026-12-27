(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.AccCore = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ALLOWED_STATUSES = Object.freeze([
    'Saved',
    'Applied',
    'Assessment',
    'Interview',
    'Offer',
    'Rejected',
    'Withdrawn'
  ]);

  const TRACKING_PARAMS = new Set([
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id',
    'fbclid', 'gclid', 'msclkid', 'mc_cid', 'mc_eid', '_ga', '_gl',
    'ref', 'referrer', 'source', 'src', 'trk', 'trkinfo', 'trackingid', 'lipi', 'lici'
  ]);

  const COMPANY_SUFFIXES = /\b(inc|llc|ltd|corp|corporation|company|co|technologies|technology|systems|solutions|group)\b/gi;

  const ROLE_SYNONYMS = Object.freeze({
    admin: 'administrator',
    sysadmin: 'systems administrator',
    sys: 'systems',
    sr: 'senior',
    jr: 'junior',
    eng: 'engineer',
    engr: 'engineer',
    ops: 'operations',
    devops: 'development operations',
    sec: 'security',
    infra: 'infrastructure'
  });

  const STORAGE_KEYS = Object.freeze({
    FIREBASE_CONFIG: 'acc_firebase_config_v1',
    DEMO_MODE: 'acc_explicit_demo_mode_v1',
    DEMO_APPS: 'acc_demo_applications_v1',
    DEMO_PREFS: 'acc_demo_preferences_v1'
  });

  const CSV_HEADERS = Object.freeze([
    'id', 'company', 'jobTitle', 'status', 'postingUrl', 'salaryRange',
    'location', 'applicationDate', 'deadline', 'followUpDate', 'notes', 'activityHistory'
  ]);

  const MAX_CSV_FILE_BYTES = 2 * 1024 * 1024;
  const MAX_CSV_ROWS = 2000;
  const MAX_URL_LENGTH = 2048;
  const MAX_ID_LENGTH = 128;
  const MAX_SHORT_FIELD_LENGTH = 240;
  const MAX_NOTES_LENGTH = 10000;
  const MAX_HISTORY_EVENTS = 500;
  const MAX_EVENT_DETAIL_LENGTH = 1000;

  const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;
  const CSV_FORMULA_PREFIX_RE = /^(?:[=+\-@\t\r]|[ \u00A0]+[=+\-@])/;
  const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

  const ALLOWED_FIREBASE_OPTIONAL_KEYS = new Set([
    'storageBucket',
    'messagingSenderId',
    'measurementId',
    'databaseURL'
  ]);

  function getLocalTodayStr(dateObj = new Date()) {
    const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function isValidIsoDateStr(dateStr) {
    if (typeof dateStr !== 'string') return false;
    const trimmed = dateStr.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
    const [year, month, day] = trimmed.split('-').map(Number);
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    const utc = new Date(Date.UTC(year, month - 1, day));
    return (
      utc.getUTCFullYear() === year &&
      utc.getUTCMonth() === month - 1 &&
      utc.getUTCDate() === day
    );
  }

  function diffDaysLocal(targetDateStr, todayStr) {
    if (!isValidIsoDateStr(targetDateStr) || !isValidIsoDateStr(todayStr)) return null;
    const [ty, tm, td] = targetDateStr.split('-').map(Number);
    const [cy, cm, cd] = todayStr.split('-').map(Number);
    const targetUTC = Date.UTC(ty, tm - 1, td);
    const todayUTC = Date.UTC(cy, cm - 1, cd);
    return Math.round((targetUTC - todayUTC) / (1000 * 60 * 60 * 24));
  }

  function generateId(prefix = 'app') {
    const safePrefix = typeof prefix === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(prefix)
      ? prefix
      : 'app';
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${safePrefix}_${crypto.randomUUID()}`;
    }
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(12);
      crypto.getRandomValues(bytes);
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      return `${safePrefix}_${Date.now()}_${hex}`;
    }
    return `${safePrefix}_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
  }

  function sanitizeRecordId(rawId, prefix = 'app') {
    if (typeof rawId !== 'string') return generateId(prefix);
    const trimmed = rawId.trim();
    if (
      !trimmed ||
      trimmed.length > MAX_ID_LENGTH ||
      DANGEROUS_KEYS.has(trimmed) ||
      trimmed === '.' ||
      trimmed === '..' ||
      trimmed.includes('..') ||
      trimmed.includes('/') ||
      trimmed.includes('\\') ||
      (trimmed.startsWith('__') && trimmed.endsWith('__')) ||
      CONTROL_CHARS_RE.test(trimmed) ||
      !SAFE_ID_RE.test(trimmed)
    ) {
      return generateId(prefix);
    }
    return trimmed;
  }

  function formatLocalTimestamp(isoString) {
    if (!isoString) return '';
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return String(isoString);
    return d.toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function safeJsonParse(rawText) {
    if (typeof rawText !== 'string') {
      throw new SyntaxError('Input must be a JSON string.');
    }
    return JSON.parse(rawText, (key, value) => (DANGEROUS_KEYS.has(key) ? undefined : value));
  }

  function safeStorageGet(storage, key) {
    try {
      const target = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
      if (!target) return null;
      return target.getItem(key);
    } catch (err) {
      return null;
    }
  }

  function safeStorageSet(storage, key, value) {
    try {
      const target = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
      if (!target) return { ok: false, error: 'Browser localStorage is unavailable.' };
      target.setItem(key, value);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'Unable to write to localStorage.' };
    }
  }

  function safeStorageRemove(storage, key) {
    try {
      const target = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
      if (!target) return { ok: false };
      target.removeItem(key);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'Unable to remove localStorage key.' };
    }
  }

  function sanitizeExternalUrl(rawUrl) {
    if (typeof rawUrl !== 'string') return null;
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_CHARS_RE.test(trimmed)) {
      return null;
    }
    if (!/^https?:\/\//i.test(trimmed)) {
      return null;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
      }
      if (!parsed.hostname || parsed.username || parsed.password) {
        return null;
      }
      return parsed.href;
    } catch (err) {
      return null;
    }
  }

  function normalizeJobUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
    const trimmed = rawUrl.trim();
    if (CONTROL_CHARS_RE.test(trimmed) || trimmed.length > MAX_URL_LENGTH) return '';
    const schemeMatch = trimmed.match(/^([a-zA-Z][a-zA-Z\d+\-.]*):/);
    if (schemeMatch && schemeMatch[1].toLowerCase() !== 'http' && schemeMatch[1].toLowerCase() !== 'https') {
      return '';
    }
    try {
      const hasProtocol = /^https?:\/\//i.test(trimmed);
      const urlObj = new URL(hasProtocol ? trimmed : `https://${trimmed}`);
      if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') {
        return '';
      }
      const hostname = urlObj.hostname.toLowerCase();
      if (!hostname) return '';
      let pathname = urlObj.pathname;
      if (pathname.length > 1) {
        pathname = pathname.replace(/\/+$/, '');
      }
      const keptParams = [];
      urlObj.searchParams.forEach((val, key) => {
        if (!TRACKING_PARAMS.has(key.toLowerCase())) {
          keptParams.push([key, val]);
        }
      });
      keptParams.sort((a, b) => a[0].localeCompare(b[0]));
      const searchStr = keptParams.length > 0
        ? '?' + keptParams.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
        : '';
      return `${hostname}${pathname}${searchStr}`;
    } catch (e) {
      return trimmed.replace(/\s+/g, ' ');
    }
  }

  function normalizeText(str) {
    if (typeof str !== 'string' || !str) return '';
    return str
      .toLowerCase()
      .replace(/[.,/#!$%^&*;:{}=\-_~()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeCompanyCore(str) {
    const base = normalizeText(str);
    const stripped = base.replace(COMPANY_SUFFIXES, ' ').replace(/\s+/g, ' ').trim();
    return stripped || base;
  }

  function tokenizeTitle(str) {
    const base = normalizeText(str);
    if (!base) return [];
    const rawTokens = base.split(' ').filter(Boolean);
    const expanded = [];
    for (const t of rawTokens) {
      if (Object.prototype.hasOwnProperty.call(ROLE_SYNONYMS, t)) {
        expanded.push(...ROLE_SYNONYMS[t].split(' '));
      } else {
        expanded.push(t);
      }
    }
    return Array.from(new Set(expanded));
  }

  function checkDuplicateMatch(candidate, existingRecord) {
    if (!candidate || !existingRecord) {
      return { isDuplicate: false, reasons: [] };
    }
    const reasons = [];

    const candUrl = normalizeJobUrl(candidate.postingUrl);
    const existUrl = normalizeJobUrl(existingRecord.postingUrl);
    if (candUrl && existUrl && candUrl === existUrl) {
      reasons.push('Identical Posting URL (normalized)');
    }

    const candCompNorm = normalizeText(candidate.company);
    const existCompNorm = normalizeText(existingRecord.company);
    const candTitleNorm = normalizeText(candidate.jobTitle);
    const existTitleNorm = normalizeText(existingRecord.jobTitle);

    if (candCompNorm && existCompNorm && candCompNorm === existCompNorm && candTitleNorm === existTitleNorm) {
      reasons.push('Exact Company & Job Title match');
    } else if (candCompNorm && existCompNorm) {
      const cCore1 = normalizeCompanyCore(candidate.company);
      const cCore2 = normalizeCompanyCore(existingRecord.company);
      const companySimilar = cCore1 === cCore2 ||
        (cCore1.length >= 4 && cCore2.length >= 4 && (cCore1.includes(cCore2) || cCore2.includes(cCore1)));

      if (companySimilar) {
        const tokens1 = tokenizeTitle(candidate.jobTitle);
        const tokens2 = tokenizeTitle(existingRecord.jobTitle);
        if (tokens1.length > 0 && tokens2.length > 0) {
          const intersection = tokens1.filter((t) => tokens2.includes(t));
          const union = new Set([...tokens1, ...tokens2]);
          const jaccard = intersection.length / union.size;
          if (jaccard >= 0.6) {
            reasons.push('Similar Company & Job Title');
          }
        }
      }
    }

    return {
      isDuplicate: reasons.length > 0,
      reasons
    };
  }

  function sanitizeShortText(val, maxLen = MAX_SHORT_FIELD_LENGTH) {
    if (typeof val !== 'string') return '';
    return val.trim().slice(0, maxLen);
  }

  function sanitizeActivityHistory(rawHistory, fallbackDetail = null) {
    const out = [];
    const now = new Date().toISOString();
    if (Array.isArray(rawHistory)) {
      for (const item of rawHistory) {
        if (out.length >= MAX_HISTORY_EVENTS) break;
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const detail = typeof item.detail === 'string' ? item.detail.trim().slice(0, MAX_EVENT_DETAIL_LENGTH) : '';
        if (!detail) continue;
        const parsedTime = typeof item.timestamp === 'string' && !Number.isNaN(new Date(item.timestamp).getTime())
          ? item.timestamp
          : now;
        out.push({
          id: sanitizeRecordId(item.id, 'evt'),
          timestamp: parsedTime,
          type: typeof item.type === 'string' && /^[a-z0-9_]{1,40}$/i.test(item.type) ? item.type : 'event',
          detail
        });
      }
    }
    if (out.length === 0 && fallbackDetail) {
      out.push({
        id: generateId('evt'),
        timestamp: now,
        type: 'created',
        detail: String(fallbackDetail).slice(0, MAX_EVENT_DETAIL_LENGTH)
      });
    }
    return out;
  }

  function mergeActivityHistories(existingHistory = [], importedHistory = []) {
    const map = new Map();
    const safeExisting = sanitizeActivityHistory(existingHistory);
    const safeImported = sanitizeActivityHistory(importedHistory);

    for (const evt of safeExisting) {
      map.set(evt.id, evt);
    }
    for (const evt of safeImported) {
      if (!map.has(evt.id)) {
        map.set(evt.id, evt);
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      const ta = new Date(a.timestamp).getTime();
      const tb = new Date(b.timestamp).getTime();
      return (Number.isFinite(ta) ? ta : 0) - (Number.isFinite(tb) ? tb : 0);
    });
  }

  function validateApplicationRecord(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const company = sanitizeShortText(raw.company);
    const jobTitle = sanitizeShortText(raw.jobTitle);
    if (!company || !jobTitle) return null;

    const status = ALLOWED_STATUSES.includes(raw.status) ? raw.status : 'Saved';
    const now = new Date().toISOString();
    const createdAt = typeof raw.createdAt === 'string' && !Number.isNaN(new Date(raw.createdAt).getTime())
      ? raw.createdAt
      : now;
    const updatedAt = typeof raw.updatedAt === 'string' && !Number.isNaN(new Date(raw.updatedAt).getTime())
      ? raw.updatedAt
      : now;

    return {
      id: sanitizeRecordId(raw.id, 'app'),
      company,
      jobTitle,
      status,
      postingUrl: sanitizeExternalUrl(raw.postingUrl) || '',
      salaryRange: sanitizeShortText(raw.salaryRange),
      location: sanitizeShortText(raw.location),
      applicationDate: isValidIsoDateStr(raw.applicationDate) ? raw.applicationDate.trim() : '',
      deadline: isValidIsoDateStr(raw.deadline) ? raw.deadline.trim() : '',
      followUpDate: isValidIsoDateStr(raw.followUpDate) ? raw.followUpDate.trim() : '',
      notes: sanitizeShortText(raw.notes, MAX_NOTES_LENGTH),
      activityHistory: sanitizeActivityHistory(raw.activityHistory, `Loaded application with status ${status}`),
      createdAt,
      updatedAt
    };
  }

  function validateWarningWindowDays(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return 3;
    return Math.max(1, Math.min(60, Math.round(num)));
  }

  // Neutralize Excel/Calc/Sheets spreadsheet formula injection (=, +, -, @, \t, \r)
  function neutralizeCsvFormula(str) {
    if (!str) return '';
    if (CSV_FORMULA_PREFIX_RE.test(str)) {
      return `'${str}`;
    }
    return str;
  }

  function escapeCsvCell(value) {
    const raw = value === null || value === undefined ? '' : String(value);
    const safe = neutralizeCsvFormula(raw);
    if (/[",\r\n]/.test(safe)) {
      return `"${safe.replace(/"/g, '""')}"`;
    }
    return safe;
  }

  function serializeApplicationsToCsv(applications) {
    const list = Array.isArray(applications) ? applications : [];
    const lines = [CSV_HEADERS.join(',')];
    for (const app of list) {
      if (!app || typeof app !== 'object') continue;
      const historyJson = JSON.stringify(Array.isArray(app.activityHistory) ? app.activityHistory : []);
      const row = [
        escapeCsvCell(app.id),
        escapeCsvCell(app.company),
        escapeCsvCell(app.jobTitle),
        escapeCsvCell(app.status),
        escapeCsvCell(app.postingUrl || ''),
        escapeCsvCell(app.salaryRange || ''),
        escapeCsvCell(app.location || ''),
        escapeCsvCell(app.applicationDate || ''),
        escapeCsvCell(app.deadline || ''),
        escapeCsvCell(app.followUpDate || ''),
        escapeCsvCell(app.notes || ''),
        escapeCsvCell(historyJson)
      ];
      lines.push(row.join(','));
    }
    return lines.join('\r\n');
  }

  function parseRfc4180Csv(text) {
    if (typeof text !== 'string') {
      throw new Error('CSV content must be text.');
    }
    const input = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
    const rows = [];
    let currentRow = [];
    let currentField = '';
    let inQuotes = false;
    let afterQuotedField = false;

    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      const next = input[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          currentField += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
          afterQuotedField = true;
        } else {
          currentField += ch;
        }
      } else {
        if (afterQuotedField && ch !== ',' && ch !== '\r' && ch !== '\n') {
          throw new Error('Malformed CSV: unexpected character after closing quote.');
        }
        if (ch === '"') {
          if (currentField.length > 0) {
            throw new Error('Malformed CSV: unexpected quote character inside unquoted field.');
          }
          inQuotes = true;
        } else if (ch === ',') {
          currentRow.push(currentField);
          currentField = '';
          afterQuotedField = false;
        } else if (ch === '\r' && next === '\n') {
          currentRow.push(currentField);
          rows.push(currentRow);
          currentRow = [];
          currentField = '';
          afterQuotedField = false;
          i++;
        } else if (ch === '\n' || ch === '\r') {
          currentRow.push(currentField);
          rows.push(currentRow);
          currentRow = [];
          currentField = '';
          afterQuotedField = false;
        } else {
          currentField += ch;
        }
      }
    }

    if (inQuotes) {
      throw new Error('Malformed CSV: unclosed quoted field.');
    }

    if (currentField.length > 0 || currentRow.length > 0) {
      currentRow.push(currentField);
      rows.push(currentRow);
    }
    return rows;
  }

  function parseAndPlanCsvImport(rawText, existingApplications = []) {
    if (typeof rawText !== 'string' || !rawText.trim()) {
      return { error: 'The CSV file is empty.', rows: [] };
    }
    if (rawText.length > MAX_CSV_FILE_BYTES) {
      return { error: 'CSV exceeds the 2 MB import limit.', rows: [] };
    }

    let rows;
    try {
      const stripped = rawText.charCodeAt(0) === 0xFEFF ? rawText.slice(1) : rawText;
      rows = parseRfc4180Csv(stripped.trim());
    } catch (err) {
      return { error: err.message || 'Unable to parse CSV file.', rows: [] };
    }

    if (rows.length < 2) {
      return { error: 'CSV must include a header row and at least one application row.', rows: [] };
    }
    if (rows.length > MAX_CSV_ROWS + 1) {
      return { error: 'Import at most 2,000 applications at a time.', rows: [] };
    }

    const header = rows[0].map((h) => h.trim());
    const idxMap = Object.create(null);
    header.forEach((h, idx) => {
      if (h && !DANGEROUS_KEYS.has(h) && idxMap[h] === undefined) {
        idxMap[h] = idx;
      }
    });

    if (idxMap.company === undefined || idxMap.jobTitle === undefined) {
      return { error: 'CSV header must include at least "company" and "jobTitle" columns.', rows: [] };
    }

    const safeExisting = Array.isArray(existingApplications) ? existingApplications : [];
    const parsedItems = [];
    const seenInCsv = [];
    const seenIdsInCsv = new Set();

    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      if (r.length === 1 && !r[0].trim()) continue;

      const getCol = (name) => (
        idxMap[name] !== undefined && r[idxMap[name]] !== undefined
          ? r[idxMap[name]].trim()
          : ''
      );

      const company = sanitizeShortText(getCol('company'));
      const jobTitle = sanitizeShortText(getCol('jobTitle'));
      if (!company || !jobTitle) continue;

      const rawStatus = getCol('status');
      const status = ALLOWED_STATUSES.includes(rawStatus) ? rawStatus : 'Saved';
      const rowId = sanitizeRecordId(getCol('id'), 'app');

      const rawPostingUrl = getCol('postingUrl');
      const sanitizedPostingUrl = rawPostingUrl ? (sanitizeExternalUrl(rawPostingUrl) || '') : '';
      const unsafeUrlStripped = Boolean(rawPostingUrl && !sanitizedPostingUrl);

      let parsedHistory = [];
      const rawHistory = getCol('activityHistory');
      if (rawHistory) {
        try {
          const parsed = safeJsonParse(rawHistory);
          if (Array.isArray(parsed)) {
            parsedHistory = sanitizeActivityHistory(parsed);
          }
        } catch (err) {
          // Keep safe fallback if malformed JSON
        }
      }
      if (parsedHistory.length === 0) {
        parsedHistory = [{
          id: generateId('evt'),
          timestamp: new Date().toISOString(),
          type: 'created',
          detail: `Imported from CSV with status ${status}`
        }];
      }

      const now = new Date().toISOString();
      const candidate = {
        id: rowId,
        company,
        jobTitle,
        status,
        postingUrl: sanitizedPostingUrl,
        salaryRange: sanitizeShortText(getCol('salaryRange')),
        location: sanitizeShortText(getCol('location')),
        applicationDate: isValidIsoDateStr(getCol('applicationDate')) ? getCol('applicationDate') : '',
        deadline: isValidIsoDateStr(getCol('deadline')) ? getCol('deadline') : '',
        followUpDate: isValidIsoDateStr(getCol('followUpDate')) ? getCol('followUpDate') : '',
        notes: sanitizeShortText(getCol('notes'), MAX_NOTES_LENGTH),
        activityHistory: parsedHistory,
        createdAt: now,
        updatedAt: now
      };

      const existingById = safeExisting.find((a) => a.id === candidate.id) || null;
      const duplicateIdInCsv = seenIdsInCsv.has(candidate.id);
      seenIdsInCsv.add(candidate.id);

      let dbDuplicate = null;
      let dbReasons = [];
      for (const ex of safeExisting) {
        if (existingById && ex.id === existingById.id) continue;
        const check = checkDuplicateMatch(candidate, ex);
        if (check.isDuplicate) {
          dbDuplicate = ex;
          dbReasons = check.reasons;
          break;
        }
      }

      let csvDuplicate = null;
      let csvReasons = [];
      for (const prev of seenInCsv) {
        const check = checkDuplicateMatch(candidate, prev);
        if (check.isDuplicate) {
          csvDuplicate = prev;
          csvReasons = check.reasons;
          break;
        }
      }

      seenInCsv.push(candidate);

      let conflictType = 'clean';
      let resolution = 'import';
      let matchSummary = '';

      if (existingById) {
        conflictType = 'id_conflict';
        resolution = 'skip';
        matchSummary = `Existing ID (${existingById.id}) for ${existingById.company} — ${existingById.jobTitle}`;
      } else if (duplicateIdInCsv) {
        conflictType = 'duplicate';
        resolution = 'skip';
        matchSummary = `Duplicate ID (${candidate.id}) appears earlier in this CSV`;
      } else if (dbDuplicate) {
        conflictType = 'duplicate';
        resolution = 'skip';
        matchSummary = `Matches saved entry "${dbDuplicate.company} — ${dbDuplicate.jobTitle}" (${dbReasons.join(', ')})`;
      } else if (csvDuplicate) {
        conflictType = 'duplicate';
        resolution = 'skip';
        matchSummary = `Matches earlier CSV row "${csvDuplicate.company} — ${csvDuplicate.jobTitle}" (${csvReasons.join(', ')})`;
      }

      if (unsafeUrlStripped) {
        matchSummary = matchSummary
          ? `${matchSummary}; non-HTTP(S) postingUrl was cleared`
          : 'Non-HTTP(S) postingUrl was cleared for safety';
      }

      parsedItems.push({
        rowIndex: i,
        candidate,
        existingById,
        conflictType,
        resolution,
        matchSummary,
        unsafeUrlStripped
      });
    }

    if (parsedItems.length === 0) {
      return { error: 'No valid rows containing both company and jobTitle were found.', rows: [] };
    }

    return { error: null, rows: parsedItems };
  }

  function buildFinalImportBatch(reviewRows) {
    const finalRecords = [];
    if (!Array.isArray(reviewRows)) return finalRecords;

    for (const item of reviewRows) {
      if (!item || item.resolution === 'skip') continue;
      if (item.conflictType === 'id_conflict' && item.existingById) {
        if (item.resolution === 'replace_dedup') {
          const mergedHistory = mergeActivityHistories(
            item.existingById.activityHistory,
            item.candidate.activityHistory
          );
          finalRecords.push({
            ...item.candidate,
            id: item.existingById.id,
            createdAt: item.existingById.createdAt || item.candidate.createdAt,
            activityHistory: mergedHistory
          });
        } else if (item.resolution === 'import_new_id') {
          finalRecords.push({
            ...item.candidate,
            id: generateId('app')
          });
        }
      } else {
        finalRecords.push(item.candidate);
      }
    }
    return finalRecords;
  }

  function validateFirebaseConfig(rawInput) {
    let parsed;
    if (typeof rawInput === 'string') {
      const cleaned = rawInput
        .trim()
        .replace(/^(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*/, '')
        .replace(/;\s*$/, '');
      if (!cleaned) {
        return { valid: false, error: 'Paste your Firebase Web Config JSON before saving.' };
      }
      try {
        parsed = safeJsonParse(cleaned);
      } catch (err) {
        return { valid: false, error: 'Invalid JSON format. Ensure keys and values are wrapped in double quotes.' };
      }
    } else {
      parsed = rawInput;
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { valid: false, error: 'Firebase configuration must be a JSON object.' };
    }

    const requiredFields = ['apiKey', 'authDomain', 'projectId', 'appId'];
    for (const field of requiredFields) {
      if (typeof parsed[field] !== 'string' || !parsed[field].trim()) {
        return {
          valid: false,
          error: 'Config JSON must include non-empty string values for apiKey, authDomain, projectId, and appId.'
        };
      }
    }

    const apiKey = parsed.apiKey.trim();
    const authDomain = parsed.authDomain.trim();
    const projectId = parsed.projectId.trim();
    const appId = parsed.appId.trim();

    if (!/^[A-Za-z0-9_-]{10,200}$/.test(apiKey)) {
      return { valid: false, error: 'Invalid apiKey format in Firebase config.' };
    }
    if (!/^(?:localhost|(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})$/i.test(authDomain)) {
      return { valid: false, error: 'Invalid authDomain hostname in Firebase config (expected e.g. project.firebaseapp.com).' };
    }
    if (!/^[a-zA-Z0-9][a-zA-Z0-9-]{1,62}$/.test(projectId)) {
      return { valid: false, error: 'Invalid projectId format in Firebase config.' };
    }
    if (!/^\d+:\d+:(?:web|android|ios):[a-zA-Z0-9._-]+$/.test(appId)) {
      return { valid: false, error: 'Invalid appId format in Firebase config (expected e.g. 1:123456:web:abcdef).' };
    }

    const sanitizedConfig = { apiKey, authDomain, projectId, appId };

    for (const optKey of ALLOWED_FIREBASE_OPTIONAL_KEYS) {
      if (parsed[optKey] !== undefined && parsed[optKey] !== null && parsed[optKey] !== '') {
        if (typeof parsed[optKey] !== 'string') {
          return { valid: false, error: `Optional field "${optKey}" must be a string.` };
        }
        const optVal = parsed[optKey].trim();
        if (optVal.length > 512 || CONTROL_CHARS_RE.test(optVal)) {
          return { valid: false, error: `Optional field "${optKey}" contains invalid characters.` };
        }
        if (optKey === 'databaseURL') {
          const safeDbUrl = sanitizeExternalUrl(optVal);
          if (!safeDbUrl || !safeDbUrl.startsWith('https://')) {
            return { valid: false, error: 'Optional databaseURL must be a valid https:// URL.' };
          }
          sanitizedConfig[optKey] = safeDbUrl;
        } else {
          sanitizedConfig[optKey] = optVal;
        }
      }
    }

    return { valid: true, config: sanitizedConfig };
  }

  function computeActiveAlerts(applications, todayLocal, warningWindowDays) {
    const list = [];
    const safeWindow = validateWarningWindowDays(warningWindowDays);
    if (!Array.isArray(applications) || !isValidIsoDateStr(todayLocal)) return list;

    for (const app of applications) {
      if (!app || app.status === 'Rejected' || app.status === 'Withdrawn') continue;

      if (app.status === 'Saved' && app.deadline) {
        const diff = diffDaysLocal(app.deadline, todayLocal);
        if (diff !== null && diff <= safeWindow) {
          list.push({
            key: `${app.id}_deadline`,
            app,
            alertType: 'Deadline',
            field: 'deadline',
            targetDate: app.deadline,
            diffDays: diff,
            urgency: diff < 0 ? 'Overdue' : diff === 0 ? 'Due today' : 'Approaching'
          });
        }
      }

      if (app.followUpDate) {
        const diff = diffDaysLocal(app.followUpDate, todayLocal);
        if (diff !== null && diff <= safeWindow) {
          list.push({
            key: `${app.id}_followup`,
            app,
            alertType: 'Follow-up',
            field: 'followUpDate',
            targetDate: app.followUpDate,
            diffDays: diff,
            urgency: diff < 0 ? 'Overdue' : diff === 0 ? 'Due today' : 'Approaching'
          });
        }
      }
    }
    return list.sort((a, b) => a.diffDays - b.diffDays);
  }

  function computeStatusCounts(applications) {
    const list = Array.isArray(applications) ? applications : [];
    const counts = { All: list.length };
    for (const st of ALLOWED_STATUSES) counts[st] = 0;
    for (const app of list) {
      if (app && Object.prototype.hasOwnProperty.call(counts, app.status)) {
        counts[app.status]++;
      }
    }
    return counts;
  }

  function filterAndSortApplications(applications, {
    searchQuery = '',
    statusFilter = 'All',
    sortBy = 'updatedAt',
    sortAsc = false
  } = {}) {
    const list = Array.isArray(applications) ? applications : [];
    const q = String(searchQuery || '').trim().toLowerCase();

    const filtered = list.filter((app) => {
      if (!app) return false;
      if (statusFilter !== 'All' && app.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (app.company || '').toLowerCase().includes(q) ||
        (app.jobTitle || '').toLowerCase().includes(q) ||
        (app.location || '').toLowerCase().includes(q) ||
        (app.notes || '').toLowerCase().includes(q) ||
        (app.salaryRange || '').toLowerCase().includes(q)
      );
    });

    return filtered.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'company') {
        cmp = (a.company || '').localeCompare(b.company || '');
      } else if (sortBy === 'status') {
        cmp = ALLOWED_STATUSES.indexOf(a.status) - ALLOWED_STATUSES.indexOf(b.status);
      } else if (sortBy === 'deadline' || sortBy === 'followUpDate' || sortBy === 'applicationDate') {
        const va = a[sortBy] || '';
        const vb = b[sortBy] || '';
        if (!va && !vb) cmp = 0;
        else if (!va) cmp = 1;
        else if (!vb) cmp = -1;
        else cmp = va.localeCompare(vb);
      } else {
        const ta = new Date(a.updatedAt || 0).getTime();
        const tb = new Date(b.updatedAt || 0).getTime();
        cmp = (Number.isFinite(ta) ? ta : 0) - (Number.isFinite(tb) ? tb : 0);
      }
      return sortAsc ? cmp : -cmp;
    });
  }

  return {
    ALLOWED_STATUSES,
    TRACKING_PARAMS,
    COMPANY_SUFFIXES,
    ROLE_SYNONYMS,
    STORAGE_KEYS,
    CSV_HEADERS,
    MAX_CSV_FILE_BYTES,
    MAX_CSV_ROWS,
    MAX_URL_LENGTH,
    MAX_ID_LENGTH,
    MAX_SHORT_FIELD_LENGTH,
    MAX_NOTES_LENGTH,
    MAX_HISTORY_EVENTS,
    getLocalTodayStr,
    isValidIsoDateStr,
    diffDaysLocal,
    generateId,
    sanitizeRecordId,
    formatLocalTimestamp,
    safeJsonParse,
    safeStorageGet,
    safeStorageSet,
    safeStorageRemove,
    sanitizeExternalUrl,
    normalizeJobUrl,
    normalizeText,
    normalizeCompanyCore,
    tokenizeTitle,
    checkDuplicateMatch,
    sanitizeActivityHistory,
    mergeActivityHistories,
    validateApplicationRecord,
    validateWarningWindowDays,
    neutralizeCsvFormula,
    escapeCsvCell,
    serializeApplicationsToCsv,
    parseRfc4180Csv,
    parseAndPlanCsvImport,
    buildFinalImportBatch,
    validateFirebaseConfig,
    computeActiveAlerts,
    computeStatusCounts,
    filterAndSortApplications
  };
});
