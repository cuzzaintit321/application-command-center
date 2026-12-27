'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../src/tracker-core.js');

test('URL sanitization blocks dangerous schemes and malformed URLs', () => {
  assert.equal(Core.sanitizeExternalUrl('https://careers.example.com/jobs/123?ref=gh'), 'https://careers.example.com/jobs/123?ref=gh');
  assert.equal(Core.sanitizeExternalUrl('  http://jobs.example.org/apply  '), 'http://jobs.example.org/apply');

  assert.equal(Core.sanitizeExternalUrl('javascript:alert(1)'), null);
  assert.equal(Core.sanitizeExternalUrl('JAVASCRIPT:alert(document.cookie)'), null);
  assert.equal(Core.sanitizeExternalUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(Core.sanitizeExternalUrl('vbscript:msgbox("x")'), null);
  assert.equal(Core.sanitizeExternalUrl('file:///etc/passwd'), null);
  assert.equal(Core.sanitizeExternalUrl('https://user:pass@example.com/login'), null);
  assert.equal(Core.sanitizeExternalUrl('https://example.com/\nbad'), null);
  assert.equal(Core.sanitizeExternalUrl('example.com/no-scheme'), null);
  assert.equal(Core.sanitizeExternalUrl('https://' + 'a'.repeat(2050) + '.com'), null);
  assert.equal(Core.sanitizeExternalUrl(''), null);
  assert.equal(Core.sanitizeExternalUrl(null), null);
});

test('URL normalization preserves path case, drops tracking params, and ignores dangerous schemes', () => {
  const norm = Core.normalizeJobUrl('HTTPS://Jobs.Example.COM/Linux/Admin/?utm_source=linkedin&id=AbC&fbclid=123');
  assert.equal(norm, 'jobs.example.com/Linux/Admin?id=AbC');

  assert.equal(Core.normalizeJobUrl('javascript:alert(1)'), '');
  assert.equal(Core.normalizeJobUrl('data:text/plain,hi'), '');
});

test('CSV export neutralizes spreadsheet formula injection characters', () => {
  assert.equal(Core.neutralizeCsvFormula('=cmd|"/C calc"!A0'), '\'=cmd|"/C calc"!A0');
  assert.equal(Core.neutralizeCsvFormula('+1+1'), '\'+1+1');
  assert.equal(Core.neutralizeCsvFormula('-1+1'), '\'-1+1');
  assert.equal(Core.neutralizeCsvFormula('@SUM(A1:A2)'), '\'@SUM(A1:A2)');
  assert.equal(Core.neutralizeCsvFormula('\t=1+1'), '\'\t=1+1');
  assert.equal(Core.neutralizeCsvFormula('\r=1+1'), '\'\r=1+1');
  assert.equal(Core.neutralizeCsvFormula('   =HYPERLINK("http://evil")'), '\'   =HYPERLINK("http://evil")');
  assert.equal(Core.neutralizeCsvFormula('Cloud Engineer'), 'Cloud Engineer');
  assert.equal(Core.neutralizeCsvFormula('https://example.com?q=1'), 'https://example.com?q=1');

  const csv = Core.serializeApplicationsToCsv([{
    id: 'app_1',
    company: '=EVIL()',
    jobTitle: '+SysAdmin',
    status: 'Saved',
    postingUrl: 'https://example.com/job',
    salaryRange: '-100k',
    location: 'Remote',
    applicationDate: '2026-12-20',
    deadline: '',
    followUpDate: '',
    notes: '@IMPORTXML("http://evil")\nLine 2',
    activityHistory: []
  }]);

  assert.match(csv, /^id,company,jobTitle,/);
  assert.ok(csv.includes('\'=EVIL(),\'+SysAdmin,Saved,https://example.com/job,\'-100k'));
  assert.ok(csv.includes('"\'@IMPORTXML(""http://evil"")\nLine 2"'));
});

test('RFC 4180 CSV parser handles BOM, multiline notes, and rejects malformed quotes', () => {
  const bomCsv = '\uFEFFcompany,jobTitle,notes\r\n"Acme, Corp","Linux Admin","Line 1\n""Quoted"" line 2"';
  const rows = Core.parseRfc4180Csv(bomCsv);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], ['company', 'jobTitle', 'notes']);
  assert.deepEqual(rows[1], ['Acme, Corp', 'Linux Admin', 'Line 1\n"Quoted" line 2']);

  assert.throws(() => Core.parseRfc4180Csv('company,jobTitle\n"Acme,Admin'), /unclosed quoted field/i);
  assert.throws(() => Core.parseRfc4180Csv('company,jobTitle\nAc"me,Admin'), /unexpected quote/i);
  assert.throws(() => Core.parseRfc4180Csv('"Acme"unexpected,Admin'), /after closing quote/i);
});

test('CSV import enforces size/row limits, prevents prototype pollution, and sanitizes IDs/URLs/dates', () => {
  const huge = 'company,jobTitle\n' + 'A,B\n'.repeat(2005);
  const tooManyRows = Core.parseAndPlanCsvImport(huge, []);
  assert.match(tooManyRows.error, /2,000/);

  const overSize = Core.parseAndPlanCsvImport('a'.repeat(Core.MAX_CSV_FILE_BYTES + 1), []);
  assert.match(overSize.error, /2 MB/);

  const maliciousCsv = [
    'id,company,jobTitle,status,postingUrl,applicationDate,activityHistory,__proto__,constructor',
    '../../secret,Acme,Cloud Engineer,InvalidStatus,javascript:alert(1),2026-02-30,"[{""id"":""evt_1"",""timestamp"":""2026-12-01T10:00:00Z"",""type"":""created"",""detail"":""ok""},{""__proto__"":{""pwn"":true}}]",x,y',
    '__proto__,Beta,SRE,Applied,https://beta.example.com/sre,2026-12-10,[],x,y'
  ].join('\n');

  const plan = Core.parseAndPlanCsvImport(maliciousCsv, []);
  assert.equal(plan.error, null);
  assert.equal(plan.rows.length, 2);
  assert.equal(({}).pwn, undefined);

  const first = plan.rows[0];
  assert.ok(!first.candidate.id.includes('/'));
  assert.ok(!first.candidate.id.includes('..'));
  assert.equal(first.candidate.status, 'Saved');
  assert.equal(first.candidate.postingUrl, '');
  assert.equal(first.unsafeUrlStripped, true);
  assert.equal(first.candidate.applicationDate, '');
  assert.equal(first.candidate.activityHistory.length, 1);

  const second = plan.rows[1];
  assert.notEqual(second.candidate.id, '__proto__');
  assert.equal(second.candidate.postingUrl, 'https://beta.example.com/sre');
  assert.equal(second.candidate.applicationDate, '2026-12-10');
});

test('CSV import detects ID conflicts, intra-CSV duplicates, and merges history without duplicates', () => {
  const existing = [{
    id: 'app_existing',
    company: 'Red Hat',
    jobTitle: 'Linux Systems Administrator',
    status: 'Applied',
    postingUrl: 'https://jobs.redhat.com/101',
    createdAt: '2026-12-01T00:00:00.000Z',
    activityHistory: [
      { id: 'evt_1', timestamp: '2026-12-01T00:00:00.000Z', type: 'created', detail: 'Created' }
    ]
  }];

  const csv = [
    'id,company,jobTitle,status,postingUrl,activityHistory',
    'app_existing,Red Hat,Linux Systems Administrator,Interview,https://jobs.redhat.com/101,"[{""id"":""evt_1"",""timestamp"":""2026-12-01T00:00:00.000Z"",""type"":""created"",""detail"":""Created""},{""id"":""evt_2"",""timestamp"":""2026-12-05T00:00:00.000Z"",""type"":""status_change"",""detail"":""Moved to Interview""}]"',
    'app_new_1,Cloudflare,Senior SRE,Saved,https://cloudflare.com/jobs/1,[]',
    'app_new_1,OtherCo,Platform Engineer,Saved,https://other.com/jobs/2,[]'
  ].join('\n');

  const plan = Core.parseAndPlanCsvImport(csv, existing);
  assert.equal(plan.error, null);
  assert.equal(plan.rows[0].conflictType, 'id_conflict');
  assert.equal(plan.rows[0].resolution, 'skip');
  assert.equal(plan.rows[1].conflictType, 'clean');
  assert.equal(plan.rows[2].conflictType, 'duplicate');

  plan.rows[0].resolution = 'replace_dedup';
  const batch = Core.buildFinalImportBatch(plan.rows);
  assert.equal(batch.length, 2);
  assert.equal(batch[0].id, 'app_existing');
  assert.equal(batch[0].createdAt, '2026-12-01T00:00:00.000Z');
  assert.equal(batch[0].activityHistory.length, 2);
});

test('Firebase config validation strictly checks schema and strips unknown keys', () => {
  const validSnippet = `const firebaseConfig = {
    "apiKey": "AIzaSyDummyKeyValue1234567890",
    "authDomain": "my-app.firebaseapp.com",
    "projectId": "my-app-prod",
    "appId": "1:1234567890:web:abcdef123456",
    "unknownExtra": "ignored",
    "__proto__": {"admin": true}
  };`;

  const res = Core.validateFirebaseConfig(validSnippet);
  assert.equal(res.valid, true);
  assert.deepEqual(Object.keys(res.config).sort(), ['apiKey', 'appId', 'authDomain', 'projectId']);
  assert.equal(({}).admin, undefined);

  assert.equal(Core.validateFirebaseConfig('[]').valid, false);
  assert.equal(Core.validateFirebaseConfig('{"apiKey": 123, "authDomain": "a.com", "projectId": "proj-1", "appId": "1:2:web:abc"}').valid, false);
  assert.equal(Core.validateFirebaseConfig('{"apiKey": "AIzaSyDummyKey123", "authDomain": "https://bad.com", "projectId": "proj-1", "appId": "1:2:web:abc"}').valid, false);
  assert.equal(Core.validateFirebaseConfig('{"apiKey": "AIzaSyDummyKey123", "authDomain": "a.firebaseapp.com", "projectId": "bad/proj", "appId": "1:2:web:abc"}').valid, false);
  assert.equal(Core.validateFirebaseConfig('{"apiKey": "AIzaSyDummyKey123", "authDomain": "a.firebaseapp.com", "projectId": "proj-1", "appId": "invalid"}').valid, false);
  assert.equal(Core.validateFirebaseConfig('{"apiKey": "AIzaSyDummyKey123", "authDomain": "a.firebaseapp.com", "projectId": "proj-1", "appId": "1:2:web:abc", "databaseURL": "http://insecure.com"}').valid, false);
});

test('Date validation rejects calendar rollovers and computes local diffs accurately', () => {
  assert.equal(Core.isValidIsoDateStr('2026-02-28'), true);
  assert.equal(Core.isValidIsoDateStr('2026-02-30'), false);
  assert.equal(Core.isValidIsoDateStr('2026-13-01'), false);
  assert.equal(Core.isValidIsoDateStr('bad-date'), false);

  assert.equal(Core.diffDaysLocal('2026-12-25', '2026-12-24'), 1);
  assert.equal(Core.diffDaysLocal('2026-12-24', '2026-12-24'), 0);
  assert.equal(Core.diffDaysLocal('2026-12-22', '2026-12-24'), -2);
  assert.equal(Core.diffDaysLocal('2026-02-30', '2026-12-24'), null);
});

test('Duplicate detector identifies normalized URLs, exact matches, and fuzzy role synonyms', () => {
  const base = {
    company: 'Canonical Inc.',
    jobTitle: 'Senior Systems Administrator',
    postingUrl: 'https://canonical.com/careers/123?utm_source=indeed'
  };

  const urlMatch = Core.checkDuplicateMatch(
    { company: 'Other Name', jobTitle: 'Different Title', postingUrl: 'http://CANONICAL.com/careers/123/' },
    base
  );
  assert.equal(urlMatch.isDuplicate, true);
  assert.ok(urlMatch.reasons.includes('Identical Posting URL (normalized)'));

  const fuzzyMatch = Core.checkDuplicateMatch(
    { company: 'Canonical', jobTitle: 'Sr SysAdmin', postingUrl: '' },
    base
  );
  assert.equal(fuzzyMatch.isDuplicate, true);
  assert.ok(fuzzyMatch.reasons.includes('Similar Company & Job Title'));

  const distinct = Core.checkDuplicateMatch(
    { company: 'Cloudflare', jobTitle: 'Frontend Designer', postingUrl: 'https://cloudflare.com/jobs/1' },
    base
  );
  assert.equal(distinct.isDuplicate, false);
});

test('Active reminders enforce status rules and sort urgency correctly', () => {
  const apps = [
    { id: '1', company: 'A', jobTitle: 'Saved Urgent', status: 'Saved', deadline: '2026-12-23', followUpDate: '' },
    { id: '2', company: 'B', jobTitle: 'Applied Deadline Ignored', status: 'Applied', deadline: '2026-12-24', followUpDate: '2026-12-26' },
    { id: '3', company: 'C', jobTitle: 'Rejected Hidden', status: 'Rejected', deadline: '2026-12-20', followUpDate: '2026-12-20' },
    { id: '4', company: 'D', jobTitle: 'Withdrawn Hidden', status: 'Withdrawn', deadline: '2026-12-20', followUpDate: '2026-12-20' },
    { id: '5', company: 'E', jobTitle: 'Too Far Out', status: 'Saved', deadline: '2026-12-30', followUpDate: '' }
  ];

  const alerts = Core.computeActiveAlerts(apps, '2026-12-24', 3);
  assert.equal(alerts.length, 2);
  assert.equal(alerts[0].app.id, '1');
  assert.equal(alerts[0].urgency, 'Overdue');
  assert.equal(alerts[1].app.id, '2');
  assert.equal(alerts[1].alertType, 'Follow-up');
  assert.equal(alerts[1].urgency, 'Approaching');
});

test('Safe storage wrappers handle throwing storage cleanly', () => {
  const brokenStorage = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('QuotaExceededError'); },
    removeItem() { throw new Error('SecurityError'); }
  };

  assert.equal(Core.safeStorageGet(brokenStorage, 'k'), null);
  assert.deepEqual(Core.safeStorageSet(brokenStorage, 'k', 'v'), { ok: false, error: 'QuotaExceededError' });
  assert.equal(Core.safeStorageRemove(brokenStorage, 'k').ok, false);
});

test('Record validation, status counting, filtering, and sorting handle edge cases', () => {
  assert.equal(Core.validateWarningWindowDays(0), 1);
  assert.equal(Core.validateWarningWindowDays(999), 60);
  assert.equal(Core.validateWarningWindowDays('not-a-number'), 3);

  assert.equal(Core.validateApplicationRecord(null), null);
  assert.equal(Core.validateApplicationRecord({ company: 'Acme', jobTitle: '' }), null);

  const sanitized = Core.validateApplicationRecord({
    id: '../../bad',
    company: '  Acme Cloud  ',
    jobTitle: '  Platform Engineer ',
    status: 'BogusStatus',
    postingUrl: 'javascript:alert(1)',
    deadline: '2026-02-30',
    followUpDate: '2026-12-28',
    notes: 'x'.repeat(12000),
    activityHistory: [{ id: 'e1', timestamp: 'invalid-ts', type: 'created', detail: 'ok' }, null]
  });

  assert.ok(!sanitized.id.includes('/'));
  assert.equal(sanitized.company, 'Acme Cloud');
  assert.equal(sanitized.status, 'Saved');
  assert.equal(sanitized.postingUrl, '');
  assert.equal(sanitized.deadline, '');
  assert.equal(sanitized.followUpDate, '2026-12-28');
  assert.equal(sanitized.notes.length, Core.MAX_NOTES_LENGTH);
  assert.equal(sanitized.activityHistory.length, 1);

  const apps = [
    { id: '1', company: 'Zeta', jobTitle: 'Cloud Ops', status: 'Interview', location: 'Remote', salaryRange: '$140k', notes: 'Terraform', deadline: '', updatedAt: '2026-12-10T00:00:00Z' },
    { id: '2', company: 'Alpha', jobTitle: 'Linux Admin', status: 'Saved', location: 'Austin', salaryRange: '$110k', notes: 'RHEL', deadline: '2026-12-30', updatedAt: '2026-12-12T00:00:00Z' },
    { id: '3', company: 'Beta', jobTitle: 'SRE', status: 'Saved', location: 'NYC', salaryRange: '$150k', notes: 'K8s', deadline: '2026-12-25', updatedAt: '2026-12-11T00:00:00Z' }
  ];

  const counts = Core.computeStatusCounts(apps);
  assert.equal(counts.All, 3);
  assert.equal(counts.Saved, 2);
  assert.equal(counts.Interview, 1);

  const searched = Core.filterAndSortApplications(apps, { searchQuery: 'terraform', statusFilter: 'All', sortBy: 'company', sortAsc: true });
  assert.equal(searched.length, 1);
  assert.equal(searched[0].id, '1');

  const sortedByDeadlineAsc = Core.filterAndSortApplications(apps, { statusFilter: 'All', sortBy: 'deadline', sortAsc: true });
  assert.deepEqual(sortedByDeadlineAsc.map((a) => a.id), ['3', '2', '1']);
});

test('mergeActivityHistories normalizes invalid timestamps and deduplicates by id', () => {
  const merged = Core.mergeActivityHistories(
    [{ id: 'evt_b', timestamp: '2026-12-05T00:00:00Z', type: 'status_change', detail: 'Earlier' }],
    [
      { id: 'evt_a', timestamp: 'not-a-date', type: 'created', detail: 'Normalized' },
      { id: 'evt_b', timestamp: '2026-12-05T00:00:00Z', type: 'status_change', detail: 'Duplicate' }
    ]
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'evt_b');
  assert.equal(merged[1].id, 'evt_a');
  assert.ok(!Number.isNaN(new Date(merged[1].timestamp).getTime()));
});
