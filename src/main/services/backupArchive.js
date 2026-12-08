/**
 * Reads a backup zip. Only the files a backup is made of are read, into memory: nothing in the zip
 * chooses where anything is written.
 * @module services/backupArchive
 */

const yauzl = require('yauzl');

/** Largest accepted size of each file, so that a made-up zip can't fill the memory. */
const LIMITS = {
  'vault.enc': 256 * 1024 * 1024,
  'config.json': 1024 * 1024,
};

/**
 * @param {import('yauzl').ZipFile} zip
 * @param {import('yauzl').Entry} entry
 * @returns {Promise<Buffer>}
 */
function readEntry(zip, entry) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err) return reject(err);
      const chunks = [];
      stream.on('data', (chunk) => chunks.push(chunk));
      stream.on('error', reject);
      stream.on('end', () => resolve(Buffer.concat(chunks)));
    });
  });
}

/**
 * @param {string} zipPath
 * @returns {Promise<{ vault: Buffer | null, config: Buffer | null }>} null for a file not in the zip.
 */
function readBackupArchive(zipPath) {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (openError, zip) => {
      if (openError) return reject(openError);
      const found = new Map();
      const fail = (err) => {
        zip.close();
        reject(err);
      };
      zip.on('error', fail);
      zip.on('end', () =>
        resolve({ vault: found.get('vault.enc') ?? null, config: found.get('config.json') ?? null })
      );
      zip.on('entry', (entry) => {
        const name = entry.fileName;
        if (!Object.hasOwn(LIMITS, name)) return zip.readEntry();
        // yauzl fails the read if an entry turns out larger than the size it states.
        if (entry.uncompressedSize > LIMITS[name]) {
          return fail(new Error(`${name} in the backup is too large`));
        }
        readEntry(zip, entry).then((data) => {
          found.set(name, data);
          zip.readEntry();
        }, fail);
      });
      zip.readEntry();
    });
  });
}

module.exports = { readBackupArchive };
