/**
 * Cryptography for vault: key derivation (PBKDF2) and authenticated encryption (AES-256-GCM).
 * Stateless; all methods are static. Single Responsibility: secure key and encrypt/decrypt.
 * @module services/CryptoService
 */

const crypto = require('crypto');

const ALGORITHM = 'aes-256-gcm';
const KEY_LENGTH = 32;
const IV_LENGTH = 16;
const AUTH_TAG_LENGTH = 16;
const SALT_LENGTH = 32;
const PBKDF2_ITERATIONS = 600000;
const PBKDF2_DIGEST = 'sha256';

/** KDF used by every vault and export written before vault format 2. Never change these. */
const LEGACY_KDF = Object.freeze({ name: 'pbkdf2' });

/** KDF for newly written vaults (format 2): scrypt, 128 MiB, per OWASP's N=2^17, r=8, p=1. */
const CURRENT_KDF = Object.freeze({ name: 'scrypt', N: 131072, r: 8, p: 1 });

/**
 * Handles key derivation and symmetric encryption/decryption for the vault.
 * Uses PBKDF2 for key derivation and AES-256-GCM for authenticated encryption.
 */
class CryptoService {
  /**
   * Derives a 256-bit key from the master password and salt.
   * @param {string} password - Master password
   * @param {Buffer} salt - Salt (must be SALT_LENGTH bytes)
   * @returns {Buffer} Derived key
   */
  static deriveKey(password, salt, kdf = LEGACY_KDF) {
    if (!Buffer.isBuffer(salt) || salt.length !== SALT_LENGTH) {
      throw new Error('Invalid salt');
    }
    if (kdf.name === 'scrypt') {
      const { N, r, p } = kdf;
      return crypto.scryptSync(password, salt, KEY_LENGTH, {
        N,
        r,
        p,
        maxmem: 256 * N * r + 1024 * 1024,
      });
    }
    return crypto.pbkdf2Sync(
      password,
      salt,
      PBKDF2_ITERATIONS,
      KEY_LENGTH,
      PBKDF2_DIGEST
    );
  }

  /**
   * Validates a KDF descriptor read from a file header. Rejects anything outside known-safe
   * bounds so a tampered header cannot force huge memory use or a trivially weak derivation.
   * @param {unknown} kdf
   * @returns {{ name: 'scrypt', N: number, r: number, p: number }}
   */
  static parseKdf(kdf) {
    if (!kdf || kdf.name !== 'scrypt') throw new Error('Invalid vault format');
    const { N, r, p } = kdf;
    const powerOfTwo = Number.isInteger(N) && N >= 2 ** 15 && N <= 2 ** 20 && (N & (N - 1)) === 0;
    if (!powerOfTwo || r !== 8 || !Number.isInteger(p) || p < 1 || p > 4) {
      throw new Error('Invalid vault format');
    }
    return { name: 'scrypt', N, r, p };
  }

  /**
   * Generates a cryptographically secure random salt.
   * @returns {Buffer}
   */
  static generateSalt() {
    return crypto.randomBytes(SALT_LENGTH);
  }

  /**
   * Encrypts plaintext with the given key. IV and auth tag are prepended/appended.
   * @param {Buffer} key - 32-byte key
   * @param {string} plaintext - UTF-8 string to encrypt
   * @returns {Buffer} IV (16) + ciphertext + authTag (16)
   */
  static encrypt(key, plaintext, aad = null) {
    if (!Buffer.isBuffer(key) || key.length !== KEY_LENGTH) {
      throw new Error('Invalid key');
    }
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
    if (aad) cipher.setAAD(aad);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return Buffer.concat([iv, encrypted, authTag]);
  }

  /**
   * Decrypts data produced by encrypt().
   * @param {Buffer} key - 32-byte key
   * @param {Buffer} data - IV + ciphertext + authTag
   * @returns {string} Decrypted UTF-8 string
   */
  static decrypt(key, data, aad = null) {
    if (!Buffer.isBuffer(key) || key.length !== KEY_LENGTH) {
      throw new Error('Invalid key');
    }
    if (!Buffer.isBuffer(data) || data.length < IV_LENGTH + AUTH_TAG_LENGTH) {
      throw new Error('Invalid ciphertext');
    }
    const iv = data.subarray(0, IV_LENGTH);
    const authTag = data.subarray(data.length - AUTH_TAG_LENGTH);
    const ciphertext = data.subarray(IV_LENGTH, data.length - AUTH_TAG_LENGTH);
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
    if (aad) decipher.setAAD(aad);
    decipher.setAuthTag(authTag);
    return decipher.update(ciphertext, undefined, 'utf8') + decipher.final('utf8');
  }
}

module.exports = CryptoService;
module.exports.LEGACY_KDF = LEGACY_KDF;
module.exports.CURRENT_KDF = CURRENT_KDF;
