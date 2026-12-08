/**
 * Checks that CONTRIBUTORS.md names everyone GitHub lists as a contributor to the repository, and
 * every co-author named in a commit. It never edits the list: people are added with their
 * agreement. Someone who doesn't want to be listed goes on the "Not listed:" line of the file.
 *
 * Run: npm run check:contributors            fails if someone is missing
 *      npm run check:contributors -- --warn  only warns
 * GH_TOKEN, if set, is used to ask GitHub. GITHUB_REPOSITORY names the repository.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { parseContributors } = require('../src/main/services/aboutInfo');

const root = path.resolve(__dirname, '..');
const repository = process.env.GITHUB_REPOSITORY || 'CodeGator/MimiDesktop';

const normal = (s) => s.trim().replace(/^@/, '').replace(/\s*\(.*\)$/, '').toLowerCase();

/** The names and GitHub logins the file accounts for, and any line the app can't read. */
function readList(text) {
  const known = new Set();
  const people = parseContributors(text).flatMap((group) => group.people);
  for (const who of people) {
    known.add(normal(who.shown));
    if (who.shown.startsWith('@')) known.add(normal(who.about.split(':')[0]));
    const login = /^https:\/\/github\.com\/([^/]+)\/?$/.exec(who.url ?? '')?.[1];
    if (login) known.add(normal(login));
  }
  const notListed = /^Not listed:(.*)$/m.exec(text)?.[1] ?? '';
  for (const name of notListed.split(',')) {
    if (name.trim()) known.add(normal(name));
  }
  const lines = text.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/);
  const unread = lines.filter((line) => line.startsWith('-')).length - people.length;
  return { known, unread };
}

/**
 * @param {string} text - CONTRIBUTORS.md
 * @param {{ login?: string, name?: string, type: string }[]} contributors - from GitHub
 * @param {string[]} coAuthors - "Name <email>" values of Co-Authored-By
 * @returns {string[]} What is wrong; empty if nothing is.
 */
function findProblems(text, contributors, coAuthors) {
  const { known, unread } = readList(text);
  const problems = new Set();
  if (unread > 0) problems.add(`${unread} line(s) of the list are not in a form the app reads.`);
  for (const who of contributors) {
    const id = who.login ?? who.name;
    if (who.type === 'Bot' || id.endsWith('[bot]')) continue;
    if (!known.has(normal(id))) {
      problems.add(`${who.login ? `@${id}` : id} is a contributor on GitHub and is not listed.`);
    }
  }
  for (const value of coAuthors) {
    const [, name, email = ''] = /^([^<]*?)\s*(?:<(.*)>)?$/.exec(value.trim()) ?? [];
    if (!name || name.endsWith('[bot]')) continue;
    const login = /^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/.exec(email)?.[1];
    if (!known.has(normal(name)) && !(login && known.has(normal(login)))) {
      problems.add(`${name} is a co-author of a commit and is not listed.`);
    }
  }
  return [...problems];
}

async function githubContributors() {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'check-contributors' };
  if (process.env.GH_TOKEN) headers.Authorization = `Bearer ${process.env.GH_TOKEN}`;
  const all = [];
  for (let page = 1; ; page++) {
    const url = `https://api.github.com/repos/${repository}/contributors?anon=1&per_page=100&page=${page}`;
    const response = await fetch(url, { headers });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for the contributors.`);
    const batch = await response.json();
    all.push(...batch);
    if (batch.length < 100) return all;
  }
}

function commitCoAuthors() {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  // A shallow copy would hide older co-authors and pass when it shouldn't.
  if (git('rev-parse', '--is-shallow-repository').trim() === 'true') {
    throw new Error('The whole history is needed: this copy of the repository is shallow.');
  }
  return git('log', '--format=%(trailers:key=Co-Authored-By,valueonly)').split('\n').filter(Boolean);
}

async function main() {
  const warnOnly = process.argv.includes('--warn');
  const text = fs.readFileSync(path.join(root, 'CONTRIBUTORS.md'), 'utf8');
  let problems;
  try {
    problems = findProblems(text, await githubContributors(), commitCoAuthors());
  } catch (err) {
    problems = [`The contributors could not be checked. ${err.message}`];
  }
  if (!problems.length) {
    console.log('CONTRIBUTORS.md is up to date.');
    return;
  }
  const mark = process.env.GITHUB_ACTIONS ? (warnOnly ? '::warning::' : '::error::') : '';
  for (const problem of problems) console.log(`${mark}CONTRIBUTORS.md: ${problem}`);
  if (!warnOnly) process.exitCode = 1;
}

if (require.main === module) main();

module.exports = { findProblems };
