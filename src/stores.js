import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

/**
 * Where a cache keeps its entries. Keys are hexadecimal strings and values are JSON-compatible objects.
 *
 * @typedef {object} CacheStore
 * @property {(key: string) => Promise<unknown>} get Resolves to the value stored for the key, or `undefined`.
 * @property {(key: string, value: unknown) => Promise<void>} set Stores the value for the key.
 */

/**
 * Keeps cache entries in memory, for tests and checkers that run more than once in one process.
 *
 * @implements {CacheStore}
 */
export class MemoryStore {
  /** @type {Map<string, unknown>} */
  #entries = new Map();

  /**
   * @param {string} key
   * @returns {Promise<unknown>}
   */
  async get(key) {
    return structuredClone(this.#entries.get(key));
  }

  /**
   * @param {string} key
   * @param {unknown} value
   * @returns {Promise<void>}
   */
  async set(key, value) {
    this.#entries.set(key, structuredClone(value));
  }
}

/**
 * Keeps each cache entry in a JSON file of a directory, which it creates. An entry is written to a temporary file and
 * renamed into place, so that checkers in other threads and processes never read a partial entry.
 *
 * @implements {CacheStore}
 */
export class FileStore {
  /** @type {string} */
  #directory;

  /**
   * @param {string} directory
   */
  constructor(directory) {
    if (typeof directory !== "string" || directory === "") {
      throw new TypeError("The cache directory must be a non-empty string.");
    }
    this.#directory = resolve(directory);
  }

  /**
   * The absolute path of the directory.
   *
   * @returns {string}
   */
  get directory() {
    return this.#directory;
  }

  /**
   * @param {string} key
   * @returns {Promise<unknown>}
   */
  async get(key) {
    try {
      return JSON.parse(await readFile(this.#path(key), "utf8"));
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") {
        return undefined;
      }
      throw error;
    }
  }

  /**
   * @param {string} key
   * @param {unknown} value
   * @returns {Promise<void>}
   */
  async set(key, value) {
    const path = this.#path(key);
    await mkdir(this.#directory, { recursive: true });
    const temporary = join(this.#directory, `${key}.${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, JSON.stringify(value));
      await rename(temporary, path);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  /**
   * @param {string} key
   * @returns {string}
   */
  #path(key) {
    if (!/^[0-9a-f]+$/u.test(key)) {
      throw new TypeError(`Invalid cache key: ${key}.`);
    }
    return join(this.#directory, `${key}.json`);
  }
}
