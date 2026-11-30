// Offline tests for create-release-issues.js and its workflow wiring.
// Run: node --test .github/scripts/

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const lib = require('./create-release-issues.js');

const ROOT = path.join(__dirname, '..', '..');
const MONDAY = new Date('2026-11-30T09:00:00Z');

function fakes({ issues = [], failOn = null, noUrlOn = null, timeoutOn = null, pages = 1 } = {}) {
  const calls = { create: [], list: 0 };
  const summary = {
    parts: [],
    addHeading(t) { this.parts.push(`# ${t}`); return this; },
    addList(items) { this.parts.push(...items.map(i => `- ${i}`)); return this; },
    addRaw(t) { this.parts.push(t); return this; },
    async write() { this.written = true; },
  };
  const github = {
    rest: {
      issues: {
        listForRepo: Symbol('listForRepo'),
        async create(args) {
          calls.create.push(args);
          if (failOn === args.title.split(':')[0]) {
            throw Object.assign(new Error('HTTP 403'), { status: 403 });
          }
          if (timeoutOn === args.title.split(':')[0]) throw new Error('socket hang up');
          if (noUrlOn === args.title.split(':')[0]) return { data: {} };
          return { data: { html_url: `https://github.com/o/r/issues/${100 + calls.create.length}` } };
        },
      },
    },
    async paginate(method, params) {
      calls.list++;
      assert.equal(method, github.rest.issues.listForRepo);
      assert.equal(params.state, 'all');
      // Simulate several pages having been joined by paginate().
      return Array.from({ length: pages }, () => []).flat().concat(issues);
    },
  };
  const core = { summary, info() {} };
  const context = { repo: { owner: 'coreos', repo: 'fedora-coreos-streams' } };
  return { github, core, context, calls, summary };
}

const readTemplate = file => `---\nname: x\n---\nBody of ${path.basename(file)}\n`;

function env(over = {}) {
  return {
    RELEASE_DATE: '2026-12-29', DRY_RUN: 'true', CONFIRM: '',
    CREATE_STABLE: 'true', CREATE_TESTING: 'true', CREATE_NEXT: 'true', ...over,
  };
}

async function run(envOver, fakeOpts, readFile = readTemplate) {
  const f = fakes(fakeOpts);
  let error = null;
  let report = null;
  try {
    report = await lib.run({ ...f, env: env(envOver), now: MONDAY, readFile });
  } catch (e) {
    error = e;
  }
  return { ...f, error, report };
}

// --- selection --------------------------------------------------------------

test('all eight stream selections', () => {
  for (let mask = 0; mask < 8; mask++) {
    const e = {
      CREATE_STABLE: String(Boolean(mask & 1)),
      CREATE_TESTING: String(Boolean(mask & 2)),
      CREATE_NEXT: String(Boolean(mask & 4)),
    };
    const want = lib.STREAMS.filter((_, i) => mask & (1 << i));
    if (want.length) assert.deepEqual(lib.selectStreams(e), want);
    else assert.throws(() => lib.selectStreams(e), /at least one stream/);
  }
});

test('booleans fail closed on malformed or missing values', () => {
  assert.equal(lib.parseBool('x', 'TRUE '), true);
  assert.equal(lib.parseBool('x', 'false'), false);
  for (const bad of ['', 'yes', '1', undefined, 'tru']) {
    assert.throws(() => lib.parseBool('x', bad), /must be true or false/);
  }
});

// --- dates --------------------------------------------------------------------

test('default date: Tuesday two weeks after this release week', () => {
  const at = iso => lib.resolveReleaseDate('', new Date(iso));
  assert.equal(at('2026-11-30T09:00:00Z'), '2026-12-15');   // Monday
  assert.equal(at('2026-12-04T23:59:00Z'), '2026-12-15');   // Friday
  assert.equal(at('2026-12-05T23:59:00Z'), '2026-12-15');   // Saturday: still this week
  assert.equal(at('2026-12-06T00:00:00Z'), '2026-12-22');   // Sunday (UTC) starts the next week
  assert.equal(at('2026-12-07T00:00:00Z'), '2026-12-22');   // next Monday
  assert.equal(at('2026-12-28T10:00:00Z'), '2027-01-12');   // year boundary
});

test('explicit dates: leap day ok, impossible dates rejected, past allowed', () => {
  assert.equal(lib.resolveReleaseDate('2028-02-29'), '2028-02-29');
  assert.equal(lib.resolveReleaseDate(' 2020-01-07 '), '2020-01-07');
  for (const bad of ['2027-02-29', '2026-02-31', '2026-13-01', '2026-1-5', 'soon']) {
    assert.throws(() => lib.resolveReleaseDate(bad), /Invalid release date/);
  }
});

// --- duplicate detection ---------------------------------------------------------

test('title matching: exact or version suffix only', () => {
  const m = t => lib.matchesRelease(t, 'stable', '2026-12-15');
  assert.ok(m('stable: new release on 2026-12-15'));
  assert.ok(m('stable: new release on 2026-12-15 (43.20261214.3.0)'));
  assert.ok(!m('stable: new release on 2026-12-15 retry'));
  assert.ok(!m('stable: new release on 2026-12-150'));
  assert.ok(!m('stable: new release on 2026-12-15 (soon)'));
  assert.ok(!m('next: new release on 2026-12-15'));
  assert.ok(!m('stable: new release on 2026-12-16'));
});

test('open and closed matches are skipped and reported; PRs ignored', async () => {
  const issues = [
    { title: 'stable: new release on 2026-12-29 (43.20261228.3.0)', state: 'open', html_url: 'u/1' },
    { title: 'testing: new release on 2026-12-29', state: 'closed', html_url: 'u/2' },
    { title: 'next: new release on 2026-12-29', state: 'open', html_url: 'u/3', pull_request: {} },
    { title: 'next: new release on 2026-12-29 extra', state: 'open', html_url: 'u/4' },
  ];
  const r = await run({ DRY_RUN: 'false', CONFIRM: 'CREATE' }, { issues, pages: 3 });
  assert.equal(r.error, null);
  assert.deepEqual(r.report.skipped, ['stable: u/1 (open)', 'testing: u/2 (closed)']);
  assert.deepEqual(r.calls.create.map(c => c.title), ['next: new release on 2026-12-29']);
  assert.deepEqual(r.calls.create[0].labels, ['jira', 'kind/release']);
  assert.equal(r.calls.create[0].body, 'Body of next.md');
});

// --- dry run and confirmation ----------------------------------------------------

test('dry runs never create, for every selection, without CREATE', async () => {
  for (let mask = 1; mask < 8; mask++) {
    const r = await run({
      CREATE_STABLE: String(Boolean(mask & 1)),
      CREATE_TESTING: String(Boolean(mask & 2)),
      CREATE_NEXT: String(Boolean(mask & 4)),
    });
    assert.equal(r.error, null);
    assert.equal(r.calls.create.length, 0);
    assert.ok(r.summary.written);
    assert.ok(r.report.planned.every(t => !/^(\w+): \1:/.test(t)), 'stream name repeated');
  }
});

test('real runs need CREATE; nothing is listed or created without it', async () => {
  const r = await run({ DRY_RUN: 'false', CONFIRM: 'yes' });
  assert.match(r.error.message, /Confirmation failed/);
  assert.equal(r.calls.create.length, 0);
  assert.equal(r.calls.list, 0);
  assert.ok(r.summary.parts.includes('# Error'));
});

test('malformed dry_run fails closed before any API call', async () => {
  const r = await run({ DRY_RUN: 'maybe' });
  assert.match(r.error.message, /dry_run/);
  assert.equal(r.calls.list + r.calls.create.length, 0);
});

// --- preflight and partial failure ----------------------------------------------

test('a missing selected template stops before any creation', async () => {
  const readFile = file => {
    if (file.endsWith('next.md')) throw new Error('ENOENT');
    return readTemplate(file);
  };
  const r = await run({ DRY_RUN: 'false', CONFIRM: 'CREATE' }, {}, readFile);
  assert.match(r.error.message, /next\.md could not be read/);
  assert.equal(r.calls.create.length, 0);
});

test('failure after one creation stops, reports created/failed/not attempted', async () => {
  const r = await run({ DRY_RUN: 'false', CONFIRM: 'CREATE' }, { failOn: 'testing' });
  assert.match(r.error.message, /testing issue failed: HTTP 403/);
  assert.equal(r.calls.create.length, 2);                 // no retry, next not tried
  const text = r.summary.parts.join('\n');
  assert.match(text, /# Created\n- stable: https:\/\/github.com\/o\/r\/issues\/101/);
  assert.match(text, /# Failed\n- testing: HTTP 403/);
  assert.match(text, /# Not attempted\n- next/);
});

test('a create error without an HTTP 4xx is reported as outcome unknown', async () => {
  const r = await run({ DRY_RUN: 'false', CONFIRM: 'CREATE' }, { timeoutOn: 'testing' });
  assert.match(r.error.message, /testing issue failed: socket hang up/);
  assert.equal(r.calls.create.length, 2);
  const text = r.summary.parts.join('\n');
  assert.match(text, /# Created\n- stable: /);
  assert.match(text, /# Failed\n- testing: outcome unknown \(socket hang up\)/);
  assert.match(text, /# Not attempted\n- next/);
});

test('a template without front matter is rejected before any creation', async () => {
  const readFile = file => (file.endsWith('testing.md') ? 'no front matter' : readTemplate(file));
  const r = await run({ DRY_RUN: 'false', CONFIRM: 'CREATE' }, {}, readFile);
  assert.match(r.error.message, /testing\.md has no front matter/);
  assert.equal(r.calls.create.length, 0);
});

test('an ambiguous create response is reported as possibly created, not retried', async () => {
  const r = await run({ DRY_RUN: 'false', CONFIRM: 'CREATE' }, { noUrlOn: 'stable' });
  assert.match(r.error.message, /possibly created/);
  assert.equal(r.calls.create.length, 1);
  const text = r.summary.parts.join('\n');
  assert.match(text, /# Failed\n- stable: possibly created/);
  assert.match(text, /# Not attempted\n- testing\n- next/);
});

test('a failure listing issues is summarised and creates nothing', async () => {
  const f = fakes();
  f.github.paginate = async () => { throw new Error('HTTP 502'); };
  await assert.rejects(lib.run({ ...f, env: env({ DRY_RUN: 'false', CONFIRM: 'CREATE' }),
    now: MONDAY, readFile: readTemplate }), /HTTP 502/);
  assert.equal(f.calls.create.length, 0);
  assert.ok(f.summary.written);
  assert.ok(f.summary.parts.includes('HTTP 502'));
});

test('a summary write failure does not hide the original error', async () => {
  const f = fakes({ failOn: 'stable' });
  f.summary.write = async () => { throw new Error('summary broke'); };
  const warnings = [];
  f.core.warning = m => warnings.push(m);
  await assert.rejects(lib.run({ ...f, env: env({ DRY_RUN: 'false', CONFIRM: 'CREATE' }),
    now: MONDAY, readFile: readTemplate }), /stable issue failed: HTTP 403/);
  assert.match(warnings[0], /summary broke/);
});

// --- workflow wiring ----------------------------------------------------------------

test('workflow YAML is wired to this module', () => {
  const yml = fs.readFileSync(
    path.join(ROOT, '.github', 'workflows', 'create-release-issues.yml'), 'utf8');
  for (const stream of lib.STREAMS) {
    assert.match(yml, new RegExp(`\\n      ${stream}:\\n[^\\n]*\\n        required: true\\n        default: true\\n        type: boolean`));
    assert.match(yml, new RegExp(`CREATE_${stream.toUpperCase()}: \\$\\{\\{ inputs\\.${stream} \\}\\}`));
  }
  assert.match(yml, /DRY_RUN: \$\{\{ inputs\.dry_run \}\}/);
  assert.match(yml, /CONFIRM: \$\{\{ inputs\.confirm \}\}/);
  assert.match(yml, /RELEASE_DATE: \$\{\{ inputs\.release_date \}\}/);
  assert.match(yml, /dry_run:\n[^\n]*\n        required: true\n        default: true\n        type: boolean/);
  assert.match(yml, /concurrency:\n  group: create-release-issues\n  cancel-in-progress: false/);
  assert.match(yml, /permissions:\n  contents: read\n  issues: write\n/);
  assert.match(yml, /require\('\.\/\.github\/scripts\/create-release-issues\.js'\)/);
});

test('real templates exist and have a body', () => {
  const cwd = process.cwd();
  process.chdir(ROOT);
  try {
    for (const stream of lib.STREAMS) assert.ok(lib.templateBody(stream).length > 100);
  } finally {
    process.chdir(cwd);
  }
});
