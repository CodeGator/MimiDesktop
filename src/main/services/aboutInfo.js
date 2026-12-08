/**
 * What the About box shows beyond name and version: the contributors (CONTRIBUTORS.md), the
 * license (LICENSE) and the open-source components, each read from what ships with the app.
 * @module services/aboutInfo
 */

const fs = require('fs');
const path = require('path');

/** @returns {string} The file's text, or '' if it can't be read. */
function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** "[text](url)" as { text, url }, or null. */
function parseLink(s) {
  const match = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(s);
  return match ? { text: match[1], url: match[2] } : null;
}

/** One line, "- **Name** ([@handle](url)): role", or null if it isn't in a form the app reads. */
function parseCredit(line) {
  const match = /^- \*\*(.+?)\*\*(?: \((\[[^\]]+\]\([^)]+\))\))?: (.+)$/.exec(line);
  if (!match) return null;
  const [, rawName, rawHandle, role] = match;
  const named = parseLink(rawName);
  const handle = rawHandle ? parseLink(rawHandle) : null;
  const name = named ? named.text : rawName;
  return {
    shown: handle ? handle.text : name,
    about: handle ? `${name}: ${role.trim()}` : role.trim(),
    url: handle?.url ?? named?.url ?? null,
  };
}

/**
 * @param {string} text - CONTRIBUTORS.md
 * @returns {{ heading: string, people: { shown: string, about: string, url: string | null }[] }[]}
 */
function parseContributors(text) {
  const groups = [];
  const key = (who) => who.shown.replace(/^@/, '').toLowerCase();
  for (const line of text.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
    if (line.startsWith('## ')) {
      groups.push({ heading: line.slice(3).trim(), people: [] });
    } else {
      const who = parseCredit(line.trimEnd());
      if (who && groups.length) groups[groups.length - 1].people.push(who);
    }
  }
  for (const group of groups) group.people.sort((a, b) => key(a).localeCompare(key(b)));
  return groups;
}

/** The folder of a dependency, looked for the way Node does. */
function findPackage(from, name, root) {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'node_modules', name);
    if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate;
    if (dir === root || dir === path.dirname(dir)) return null;
  }
}

/** The text of a package's license file(s). */
function licenseText(dir) {
  return fs
    .readdirSync(dir)
    .filter((file) => /^(licen[cs]e|copying|notice)/i.test(file))
    .map((file) => readText(path.join(dir, file)).trim())
    .filter(Boolean)
    .join('\n\n');
}

/** A package.json's web address. */
function homepage(manifest) {
  const repository = manifest.repository?.url ?? manifest.repository ?? '';
  const address = manifest.homepage || String(repository);
  const url = address.replace(/^git\+/, '').replace(/^git:\/\//, 'https://').replace(/\.git$/, '');
  return /^https?:\/\//.test(url) ? url : '';
}

/**
 * Every package the app runs on: its dependencies and theirs.
 * @param {string} appDir - Folder holding the app's package.json and node_modules.
 */
function listPackages(appDir) {
  const found = new Map();
  const visit = (dir) => {
    const manifest = JSON.parse(readText(path.join(dir, 'package.json')) || '{}');
    for (const name of Object.keys(manifest.dependencies ?? {})) {
      const child = findPackage(dir, name, appDir);
      if (!child) continue;
      const info = JSON.parse(readText(path.join(child, 'package.json')) || '{}');
      const key = `${name}@${info.version}`;
      if (found.has(key)) continue;
      found.set(key, {
        name,
        version: info.version ?? '',
        description: info.description ?? '',
        license: typeof info.license === 'string' ? info.license : '',
        link: homepage(info),
        text: licenseText(child),
      });
      visit(child);
    }
  };
  visit(appDir);
  return [...found.values()];
}

/**
 * Electron, which the app runs in. Its license file is beside the program.
 * @param {string} programDir
 */
function electronComponent(programDir) {
  return {
    name: 'Electron',
    version: process.versions.electron,
    description:
      `Includes Chromium ${process.versions.chrome} and Node.js ${process.versions.node}. ` +
      'Their licenses are in LICENSES.chromium.html, in the folder the program is in.',
    license: 'MIT',
    link: 'https://www.electronjs.org',
    text:
      readText(path.join(programDir, 'LICENSE.electron.txt')) ||
      readText(path.join(programDir, 'LICENSE')),
  };
}

/**
 * @param {string} appDir
 * @param {string} programDir
 */
function getAboutInfo(appDir, programDir) {
  const components = [electronComponent(programDir), ...listPackages(appDir)];
  components.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  return {
    license: readText(path.join(appDir, 'LICENSE')),
    contributors: parseContributors(readText(path.join(appDir, 'CONTRIBUTORS.md'))),
    components,
  };
}

module.exports = { getAboutInfo, parseContributors };
