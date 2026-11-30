// Creates the stable/testing/next release issues from the issue templates.
// Called by .github/workflows/create-release-issues.yml through
// actions/github-script; tested by create-release-issues.test.js
// (`node --test .github/scripts/create-release-issues.test.js`).

'use strict';

const fs = require('fs');
const path = require('path');

const STREAMS = ['stable', 'testing', 'next'];
const TEMPLATE_DIR = path.join('.github', 'ISSUE_TEMPLATE');
const LABELS = ['jira', 'kind/release'];
// Executors append the version to the title once the build exists,
// e.g. "stable: new release on 2026-12-15 (43.20261214.3.0)".
const VERSION_SUFFIX = String.raw` \(\d+\.\d{8}\.\d+\.\d+\)`;

// Workflow boolean inputs arrive as the strings "true"/"false".
// Anything else is a wiring bug: fail closed instead of guessing.
function parseBool(name, value) {
  const v = String(value === undefined ? '' : value).trim().toLowerCase();
  if (v === 'true') return true;
  if (v === 'false') return false;
  throw new Error(`Input ${name} must be true or false, got "${value}".`);
}

function selectStreams(env) {
  const selected = STREAMS.filter(stream =>
    parseBool(stream, env[`CREATE_${stream.toUpperCase()}`]));
  if (!selected.length) {
    throw new Error('Select at least one stream (stable, testing or next).');
  }
  return selected;
}

function isValidDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const d = new Date(`${text}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

// Blank input: the Tuesday two weeks after this release week's Tuesday
// (UTC; Monday through Saturday give the same date, Sunday starts the next week).
function resolveReleaseDate(input, now = new Date()) {
  const text = String(input || '').trim();
  if (text) {
    if (!isValidDate(text)) throw new Error(`Invalid release date: ${text}`);
    return text;
  }
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  d.setUTCDate(d.getUTCDate() + (2 - d.getUTCDay()) + 14);
  return d.toISOString().slice(0, 10);
}

function canonicalTitle(stream, date) {
  return `${stream}: new release on ${date}`;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Exact canonical title, optionally followed by the version suffix.
function matchesRelease(title, stream, date) {
  const re = new RegExp(`^${escapeRegExp(canonicalTitle(stream, date))}(?:${VERSION_SUFFIX})?$`);
  return re.test(String(title || '').trim());
}

function templateBody(stream, readFile = fs.readFileSync) {
  const file = path.join(TEMPLATE_DIR, `${stream}.md`);
  let text;
  try {
    text = readFile(file, 'utf8');
  } catch (e) {
    throw new Error(`Template ${file} could not be read: ${e.message}`);
  }
  const frontMatter = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;
  if (!frontMatter.test(text)) throw new Error(`Template ${file} has no front matter.`);
  const body = text.replace(frontMatter, '').trim();
  if (!body) throw new Error(`Template ${file} is empty.`);
  return body;
}

async function run({ github, context, core, env = process.env, now = new Date(), readFile }) {
  const report = {
    mode: '', date: '', streams: [],
    planned: [], created: [], skipped: [], failed: [], notAttempted: [],
  };
  let error = null;
  try {
    const dryRun = parseBool('dry_run', env.DRY_RUN);
    report.mode = dryRun ? 'dry run' : 'create';
    report.streams = selectStreams(env);
    report.date = resolveReleaseDate(env.RELEASE_DATE, now);
    if (!dryRun && String(env.CONFIRM || '').trim().toUpperCase() !== 'CREATE') {
      throw new Error('Confirmation failed: enter CREATE to create issues (not needed for a dry run).');
    }

    // Read every selected template before creating anything.
    const bodies = {};
    for (const stream of report.streams) bodies[stream] = templateBody(stream, readFile);

    const { owner, repo } = context.repo;
    const issues = (await github.paginate(github.rest.issues.listForRepo,
      { owner, repo, state: 'all', per_page: 100 }))
      .filter(issue => !issue.pull_request);

    const todo = [];
    for (const stream of report.streams) {
      const match = issues.find(issue => matchesRelease(issue.title, stream, report.date));
      if (match) {
        report.skipped.push(`${stream}: ${match.html_url} (${match.state})`);
      } else {
        todo.push(stream);
      }
    }

    for (let i = 0; i < todo.length; i++) {
      const stream = todo[i];
      const title = canonicalTitle(stream, report.date);
      if (dryRun) {
        report.planned.push(title);
        continue;
      }
      try {
        const res = await github.rest.issues.create({
          owner, repo, title, body: bodies[stream], labels: LABELS,
        });
        const url = res && res.data && res.data.html_url;
        if (!url) {
          // GitHub may have created it anyway: never assume it is absent.
          report.failed.push(`${stream}: possibly created (GitHub returned no issue link); check the issues list before running again`);
          report.notAttempted.push(...todo.slice(i + 1));
          throw new Error(`The ${stream} issue was possibly created but GitHub returned no link.`);
        }
        report.created.push(`${stream}: ${url}`);
      } catch (e) {
        if (report.failed.length) throw e;
        // Stop at the first failure: it is usually shared (permissions, rate
        // limit). Never retry automatically. Only a 4xx answer proves the issue
        // was not created; timeouts and 5xx may hide a created issue.
        const definite = Number.isInteger(e.status) && e.status >= 400 && e.status < 500;
        report.failed.push(definite
          ? `${stream}: ${e.message}`
          : `${stream}: outcome unknown (${e.message}); check the issues list before running again`);
        report.notAttempted.push(...todo.slice(i + 1));
        throw new Error(`Creating the ${stream} issue failed: ${e.message}`);
      }
    }
  } catch (e) {
    error = e;
  }
  try {
    await writeSummary(core, report, error);
  } catch (summaryError) {
    // Never let a summary problem hide the real result.
    core.warning && core.warning(`Could not write the run summary: ${summaryError.message}`);
    if (!error) throw summaryError;
  }
  if (error) throw error;
  return report;
}

async function writeSummary(core, r, error) {
  const lines = [
    `Mode: ${r.mode || 'unknown'}`,
    `Release date: ${r.date || 'unknown'}`,
    `Streams: ${r.streams.join(', ') || 'none'}`,
  ];
  const sections = [
    ['Would create', r.planned], ['Created', r.created],
    ['Skipped existing', r.skipped], ['Failed', r.failed], ['Not attempted', r.notAttempted],
  ];
  core.info(lines.join('\n'));
  const summary = core.summary.addHeading('Release issues').addList(lines);
  for (const [title, items] of sections) {
    if (!items.length) continue;
    core.info(`${title}:\n${items.join('\n')}`);
    summary.addHeading(title, 3).addList(items);
  }
  if (!error && r.mode === 'dry run' && !r.planned.length) {
    summary.addRaw('No new issues would be created.', true);
  }
  if (!error && r.mode === 'create' && !r.created.length) {
    summary.addRaw('No new issues created.', true);
  }
  if (error) summary.addHeading('Error', 3).addRaw(error.message, true);
  await summary.write();
}

module.exports = {
  STREAMS, parseBool, selectStreams, isValidDate, resolveReleaseDate,
  canonicalTitle, matchesRelease, templateBody, run,
};
