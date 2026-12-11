/**
 * Vault service: encrypted file storage for secrets (passwords and notes).
 * Single Responsibility: unlock/lock vault with master password, CRUD secrets, persist encrypted.
 * Depends on CryptoService for key derivation and AES-GCM; file I/O is async.
 * @module services/VaultService
 */

const fs = require('fs').promises;
const { constants: fsConstants } = require('fs');
const path = require('path');
const crypto = require('crypto');
const CryptoService = require('./CryptoService');
const {
  SERIALIZATION_VERSION,
  defaultDataForType,
  isV2SecretRecord,
  migrateSecretV1ToV2,
} = require('./secretPayload');

/**
 * Version of the vault file header (salt + encrypted blob layout).
 * 1: PBKDF2-SHA256 (600k), no header authentication. Still readable; upgraded on unlock.
 * 2: header carries the KDF (scrypt) and is authenticated as GCM additional data.
 */
const VAULT_VERSION = 2;
const LEGACY_VAULT_VERSION = 1;

/** Minimum length for a new or changed master password. Not applied when unlocking an existing vault. */
const MIN_MASTER_PASSWORD_LENGTH = 12;

/** Binds the header fields to the ciphertext so editing the salt or KDF parameters fails to decrypt. */
function headerAad(version, kdf, salt) {
  return Buffer.from(`mimi-vault|${version}|${kdf.name}|${kdf.N}|${kdf.r}|${kdf.p}|${salt.toString('base64')}`, 'utf8');
}

/**
 * In-memory representation of a single secret (login, API key, or note).
 * On disk (v2): { id, name, type, createdAt, updatedAt, data } where `data` is type-specific.
 */
class Secret {
  /**
   * @param {Object} options
   * @param {string} [options.id]
   * @param {string} options.name
   * @param {'password'|'note'|'apikey'} options.type
   * @param {Object} [options.data] - Type-specific payload (merged with defaults)
   * @param {number} [options.createdAt]
   * @param {number} [options.updatedAt]
   */
  constructor({ id, name, type, data = {}, createdAt, updatedAt }) {
    this.id = id ?? crypto.randomUUID();
    this.name = name ?? '';
    this.type = type ?? 'password';
    const base = defaultDataForType(this.type);
    this.data = { ...base, ...data };
    const now = Date.now();
    this.createdAt = createdAt ?? now;
    this.updatedAt = updatedAt ?? now;
  }

  /**
   * Returns a plain object suitable for JSON and IPC (no methods).
   */
  toJSON() {
    return {
      id: this.id,
      name: this.name,
      type: this.type,
      data: { ...this.data },
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }

  /**
   * @param {Object} obj - Plain object from JSON/payload (v2 shape, or v1 after migration)
   * @returns {Secret}
   */
  static fromJSON(obj) {
    const normalized = isV2SecretRecord(obj) ? obj : migrateSecretV1ToV2(obj);
    return new Secret({
      id: normalized.id,
      name: normalized.name,
      type: normalized.type,
      data: normalized.data,
      createdAt: normalized.createdAt,
      updatedAt: normalized.updatedAt,
    });
  }
}

/**
 * Manages the encrypted vault file: unlock with master password, CRUD secrets, persist encrypted.
 */
class VaultService {
  /**
   * @param {string} vaultPath - Absolute path to the vault file
   */
  constructor(vaultPath) {
    this.vaultPath = vaultPath;
    /** @type {Buffer | null} */
    this._key = null;
    /** @type {Buffer | null} Salt and KDF the current key was derived with. */
    this._salt = null;
    /** @type {{ name: string, N?: number, r?: number, p?: number } | null} */
    this._kdf = null;
    /** @type {Secret[]} */
    this._secrets = [];
    /**
     * `serializationVersion` from the decrypted vault JSON for `vaultPath` (updated on unlock and each save).
     * Null while locked; cannot be read from disk without the master password.
     * @type {number | null}
     */
    this._vaultDataFileSerializationVersion = null;
  }

  /**
   * Unlocks the vault with the master password. Creates a new vault if the file does not exist.
   * @param {string} masterPassword
   * @returns {{ created: boolean }} created true if a new vault was created
   */
  async unlock(masterPassword) {
    if (!masterPassword || typeof masterPassword !== 'string') {
      throw new Error('Master password is required');
    }
    try {
      const raw = await fs.readFile(this.vaultPath);
      const header = JSON.parse(raw.toString('utf8'));
      const headerVersion = header.version ?? 1;
      if (headerVersion > VAULT_VERSION) {
        throw new Error('This vault was created by a newer version of the application. Please upgrade to open it.');
      }
      if (
        (headerVersion !== VAULT_VERSION && headerVersion !== LEGACY_VAULT_VERSION) ||
        !header.salt ||
        !header.data
      ) {
        throw new Error('Invalid vault format');
      }
      const isLegacy = headerVersion === LEGACY_VAULT_VERSION;
      const salt = Buffer.from(header.salt, 'base64');
      const data = Buffer.from(header.data, 'base64');
      const kdf = isLegacy ? CryptoService.LEGACY_KDF : CryptoService.parseKdf(header.kdf);
      const aad = isLegacy ? null : headerAad(headerVersion, kdf, salt);
      this._key = CryptoService.deriveKey(masterPassword, salt, kdf);
      const plaintext = CryptoService.decrypt(this._key, data, aad);
      const payload = JSON.parse(plaintext);
      const dataVersion = payload.serializationVersion ?? 1;
      if (dataVersion > SERIALIZATION_VERSION) {
        throw new Error('This vault was created by a newer version of the application. Please upgrade to open it.');
      }
      let needsRewrite = isLegacy;
      let secretsRaw = payload.secrets ?? [];
      if (dataVersion < SERIALIZATION_VERSION) {
        secretsRaw = secretsRaw.map((s) => migrateSecretV1ToV2(s));
        needsRewrite = true;
      }
      this._secrets = secretsRaw.map((s) => Secret.fromJSON(s));
      this._salt = salt;
      this._kdf = kdf;
      if (isLegacy) {
        // Re-encrypt under the current KDF with a fresh salt. Keep the old file: older app versions
        // cannot open format 2, so this is the only way back.
        await this._backupLegacyFile();
        this._rekey(masterPassword);
      }
      if (needsRewrite) {
        await this._persist();
      } else {
        this._vaultDataFileSerializationVersion = dataVersion;
      }
      return { created: false };
    } catch (err) {
      if (err.code === 'ENOENT') {
        this._requireStrongEnough(masterPassword);
        this._secrets = [];
        this._rekey(masterPassword);
        await this._persist();
        return { created: true };
      }
      if (
        err.message &&
        (err.message.includes('Invalid') ||
          err.message.includes('decrypt') ||
          err.message.includes('authenticate') ||
          err.message.includes('Unsupported state'))
      ) {
        throw new Error('Invalid Password');
      }
      throw err;
    }
  }

  /**
   * Derives a new key with the current KDF and a fresh salt, replacing (and zeroing) the old key.
   * @private
   */
  _rekey(password) {
    const old = this._key;
    this._salt = CryptoService.generateSalt();
    this._kdf = CryptoService.CURRENT_KDF;
    this._key = CryptoService.deriveKey(password, this._salt, this._kdf);
    if (old) old.fill(0);
  }

  /** @private */
  _requireStrongEnough(password) {
    if (typeof password !== 'string' || password.length < MIN_MASTER_PASSWORD_LENGTH) {
      throw new Error(`Master password must be at least ${MIN_MASTER_PASSWORD_LENGTH} characters`);
    }
  }

  /** Copies a format 1 vault to `<vault>.v1.bak` once, before it is upgraded. @private */
  async _backupLegacyFile() {
    try {
      await fs.copyFile(this.vaultPath, `${this.vaultPath}.v1.bak`, fsConstants.COPYFILE_EXCL);
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }

  /**
   * Clears the in-memory key and secrets. Does not overwrite the file.
   */
  lock() {
    if (this._key) {
      this._key.fill(0);
    }
    this._key = null;
    this._salt = null;
    this._kdf = null;
    this._secrets = [];
    this._vaultDataFileSerializationVersion = null;
  }

  isUnlocked() {
    return this._key !== null;
  }

  /**
   * Serialization version stored inside the encrypted vault payload for the current file (same as on disk after last save).
   * @returns {number | null} null if the vault is locked
   */
  getVaultDataFileSerializationVersion() {
    if (!this._key) return null;
    return this._vaultDataFileSerializationVersion;
  }

  /**
   * Encrypts current secrets and writes the vault file (format 2: version, kdf, salt, base64 data).
   * Writes to a temporary file and renames it, so a crash cannot leave a half-written vault.
   * @private
   */
  async _persist() {
    if (!this._key) throw new Error('Vault is locked');
    const payload = JSON.stringify({
      serializationVersion: SERIALIZATION_VERSION,
      secrets: this._secrets.map((s) => s.toJSON()),
    });
    const data = CryptoService.encrypt(this._key, payload, headerAad(VAULT_VERSION, this._kdf, this._salt));
    const header = {
      version: VAULT_VERSION,
      kdf: { name: this._kdf.name, N: this._kdf.N, r: this._kdf.r, p: this._kdf.p },
      salt: this._salt.toString('base64'),
      data: data.toString('base64'),
    };
    const tmp = `${this.vaultPath}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(header), 'utf8');
    await fs.rename(tmp, this.vaultPath);
    this._vaultDataFileSerializationVersion = SERIALIZATION_VERSION;
  }

  /** @returns {Object[]} Array of plain secret objects for IPC/renderer. */
  getSecrets() {
    if (!this._key) throw new Error('Vault is locked');
    return this._secrets.map((s) => s.toJSON());
  }

  /**
   * @param {{ name: string, type: 'password'|'note'|'apikey', username?: string, password?: string, url?: string, comments?: string, note?: string, expiresOn?: string, key?: string }} input - Flat IPC shape; mapped into `data`.
   * @returns {Object} Created secret (toJSON)
   */
  createSecret(input) {
    if (!this._key) throw new Error('Vault is locked');
    const type = input.type ?? 'password';
    const data = defaultDataForType(type);
    if (type === 'password') {
      data.url = input.url ?? '';
      data.username = input.username ?? '';
      data.password = input.password ?? '';
      data.comments = input.comments ?? '';
    } else if (type === 'note') {
      data.note = input.note ?? '';
    } else if (type === 'apikey') {
      data.key = input.key ?? input.password ?? '';
      data.comments = input.comments ?? '';
      data.expiresOn = typeof input.expiresOn === 'string' ? input.expiresOn : '';
    }
    const secret = new Secret({
      name: input.name ?? '',
      type,
      data,
    });
    this._secrets.push(secret);
    return this._saveAndReturn(secret);
  }

  /**
   * @param {string} id - Secret id
   * @param {Object} updates - Flat fields; applied into `data` according to current `type`.
   * @returns {Promise<Object>} Updated secret (toJSON)
   */
  updateSecret(id, updates) {
    if (!this._key) throw new Error('Vault is locked');
    const secret = this._secrets.find((s) => s.id === id);
    if (!secret) throw new Error('Secret not found');
    if (updates.type !== undefined && updates.type !== secret.type) {
      secret.type = updates.type;
      secret.data = { ...defaultDataForType(secret.type) };
    } else if (updates.type !== undefined) {
      secret.type = updates.type;
    }
    if (updates.name !== undefined) secret.name = updates.name;
    const t = secret.type;
    secret.data = { ...defaultDataForType(t), ...secret.data };
    if (t === 'password') {
      if (updates.url !== undefined) secret.data.url = updates.url;
      if (updates.username !== undefined) secret.data.username = updates.username;
      if (updates.password !== undefined) secret.data.password = updates.password;
      if (updates.comments !== undefined) secret.data.comments = updates.comments;
    } else if (t === 'note') {
      if (updates.note !== undefined) secret.data.note = updates.note;
    } else if (t === 'apikey') {
      if (updates.key !== undefined) secret.data.key = updates.key;
      if (updates.password !== undefined) secret.data.key = updates.password;
      if (updates.comments !== undefined) secret.data.comments = updates.comments;
      if (updates.expiresOn !== undefined) secret.data.expiresOn = updates.expiresOn ?? '';
    }
    secret.updatedAt = Date.now();
    return this._saveAndReturn(secret);
  }

  /** @param {string} id - Secret id to remove */
  deleteSecret(id) {
    if (!this._key) throw new Error('Vault is locked');
    const index = this._secrets.findIndex((s) => s.id === id);
    if (index === -1) throw new Error('Secret not found');
    this._secrets.splice(index, 1);
    return this._persist();
  }

  async _saveAndReturn(secret) {
    await this._persist();
    return secret.toJSON();
  }

  /**
   * Re-encrypts the vault with a new master password. Verifies current password first.
   */
  async changeMasterPassword(currentPassword, newPassword) {
    if (!this._key) throw new Error('Vault is locked');
    // The vault is unlocked, so its key is already known; verify the typed password against the
    // same salt and KDF rather than re-reading the file.
    const currentKey = CryptoService.deriveKey(currentPassword, this._salt, this._kdf);
    const matches = crypto.timingSafeEqual(currentKey, this._key);
    currentKey.fill(0);
    if (!matches) throw new Error('Wrong current password');
    this._requireStrongEnough(newPassword);
    this._rekey(newPassword);
    await this._persist();
    return true;
  }
}

module.exports = VaultService;
module.exports.Secret = Secret;
module.exports.migrateSecretV1ToV2 = migrateSecretV1ToV2;
module.exports.SERIALIZATION_VERSION = SERIALIZATION_VERSION;
module.exports.MIN_MASTER_PASSWORD_LENGTH = MIN_MASTER_PASSWORD_LENGTH;
