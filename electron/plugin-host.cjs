'use strict';

// OFMP plugin host: scans <root>/Local-plugin, manages the offline/online
// plugin catalogue and installs verified ZIP packages. Pure Node (no Electron
// imports) so the logic can be tested with node:test.

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const PLUGIN_API_VERSION = 1;
const PLUGIN_AGREEMENT_VERSION = 1;
const MANIFEST_FILE = 'plugin.json';
const LOCAL_PLUGIN_FOLDER = 'Local-plugin';
const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,62}[a-z0-9]$/;
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const STORE_KEY_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const WINDOWS_RESERVED_PATTERN = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_MAIN_BYTES = 1024 * 1024;
const MAX_STYLE_BYTES = 256 * 1024;
const MAX_STYLES_BYTES = 1024 * 1024;
const MAX_STYLE_COUNT = 16;
const MAX_COMMANDS = 32;
const MAX_ZIP_BYTES = 16 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 16 * 1024 * 1024;
const MAX_ZIP_FILES = 200;
const MAX_CATALOG_BYTES = 1024 * 1024;
const MAX_CATALOG_PLUGINS = 200;
const MAX_STORAGE_VALUE_BYTES = 16 * 1024;
const MAX_STORAGE_TOTAL_BYTES = 64 * 1024;
const MAX_STORAGE_KEYS = 64;
const MAX_AI_CONFIG_BYTES = 16 * 1024;
const DOWNLOAD_TIMEOUT_MS = 20000;
const MAX_HTTP_REQUEST_BYTES = 2 * 1024 * 1024;
const MAX_HTTP_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_HTTP_HEADERS = 32;
const MAX_HTTP_HEADER_BYTES = 16 * 1024;
const MAX_HTTP_URL_LENGTH = 4096;
const MIN_HTTP_TIMEOUT_MS = 1000;
const MAX_HTTP_TIMEOUT_MS = 180000;
const DEFAULT_HTTP_TIMEOUT_MS = 120000;
const HTTP_METHODS = new Set(['GET', 'POST']);
const HTTP_HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const HTTP_REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,80}$/;
const FORBIDDEN_HTTP_HEADERS = new Set([
  'host', 'content-length', 'connection', 'cookie', 'transfer-encoding', 'upgrade',
  'proxy-authorization', 'proxy-connection', 'keep-alive', 'te',
]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

async function lstatSafe(file) {
  try {
    return await fs.lstat(file);
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null;
    throw error;
  }
}

function isInside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function messageOf(error) {
  return error && error.message ? error.message : String(error);
}

function normalizeStoreSource(input) {
  if (input === undefined || input === null) return '';
  if (typeof input !== 'string') throw new Error('Store source must be a URL string');
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (trimmed.length > 2048) throw new Error('Store source URL is too long');
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error('Store source must be a valid http(s) URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Store source must use http or https');
  }
  return url.toString();
}

function normalizeRelativeAssetPath(value, extension) {
  if (typeof value !== 'string') return null;
  const relative = value.trim();
  if (!relative || relative.length > 240) return null;
  if (relative.includes('\0') || relative.includes('\\')) return null;
  if (relative.startsWith('/') || /^[A-Za-z]:/.test(relative)) return null;
  if (!relative.toLowerCase().endsWith(extension)) return null;
  const segments = relative.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) return null;
  return relative;
}

function normalizeManifest(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('plugin.json must contain a JSON object');
  }
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!PLUGIN_ID_PATTERN.test(id)) {
    throw new Error('id must be 2-64 characters matching ^[a-z0-9][a-z0-9._-]{0,62}[a-z0-9]$');
  }
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name || name.length > 80) throw new Error('name is required and must be at most 80 characters');
  const version = typeof raw.version === 'string' ? raw.version.trim() : '';
  if (!VERSION_PATTERN.test(version)) throw new Error('version must use semantic versioning (for example 1.0.0)');
  if (raw.apiVersion !== PLUGIN_API_VERSION) throw new Error(`apiVersion must be ${PLUGIN_API_VERSION}`);
  const main = normalizeRelativeAssetPath(raw.main, '.js');
  if (!main) throw new Error('main must be a relative .js file inside the plugin folder');
  let styles = [];
  if (raw.styles !== undefined) {
    if (!Array.isArray(raw.styles)) throw new Error('styles must be an array of relative .css files');
    if (raw.styles.length > MAX_STYLE_COUNT) throw new Error(`styles supports at most ${MAX_STYLE_COUNT} files`);
    const seen = new Set();
    for (const item of raw.styles) {
      const style = normalizeRelativeAssetPath(item, '.css');
      if (!style) throw new Error('styles must contain only relative .css files inside the plugin folder');
      if (seen.has(style)) throw new Error(`Duplicate styles entry: ${style}`);
      seen.add(style);
      styles.push(style);
    }
  }
  const description = typeof raw.description === 'string' ? raw.description.trim() : '';
  if (description.length > 500) throw new Error('description must be at most 500 characters');
  const author = typeof raw.author === 'string' ? raw.author.trim() : '';
  if (author.length > 80) throw new Error('author must be at most 80 characters');
  let homepage = '';
  if (raw.homepage !== undefined && raw.homepage !== '') {
    if (typeof raw.homepage !== 'string' || raw.homepage.length > 300) throw new Error('homepage must be a URL of at most 300 characters');
    try {
      const url = new URL(raw.homepage.trim());
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('protocol');
      homepage = url.toString();
    } catch {
      throw new Error('homepage must be an http(s) URL');
    }
  }
  return {
    id, name, version, apiVersion: PLUGIN_API_VERSION, main,
    styles, description, author, homepage,
  };
}

async function resolvePluginFile(pluginDir, relativePath, label, maxBytes) {
  const candidate = path.join(pluginDir, ...relativePath.split('/'));
  let stat;
  try {
    stat = await lstatSafe(candidate);
  } catch (error) {
    throw new Error(`${label} file cannot be read: ${relativePath} (${messageOf(error)})`);
  }
  if (!stat || !stat.isFile()) throw new Error(`${label} file is missing: ${relativePath}`);
  if (stat.size > maxBytes) throw new Error(`${label} file is too large: ${relativePath}`);
  let realDir;
  let realFile;
  try {
    realDir = await fs.realpath(pluginDir);
    realFile = await fs.realpath(candidate);
  } catch (error) {
    throw new Error(`${label} file cannot be resolved: ${relativePath} (${messageOf(error)})`);
  }
  if (!isInside(realDir, realFile)) throw new Error(`${label} file must stay inside the plugin folder: ${relativePath}`);
  return candidate;
}

// Returns { manifest, mainFile, styleFiles } or throws a descriptive Error.
async function validatePluginDirectory(pluginDir) {
  const manifestPath = path.join(pluginDir, MANIFEST_FILE);
  const stat = await lstatSafe(manifestPath);
  if (!stat) throw new Error('plugin.json is missing');
  if (!stat.isFile()) throw new Error('plugin.json must be a regular file');
  if (stat.size > MAX_MANIFEST_BYTES) throw new Error('plugin.json is too large (max 64 KB)');
  let raw;
  try {
    raw = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  } catch (error) {
    throw new Error(`plugin.json is not valid JSON: ${messageOf(error)}`);
  }
  const manifest = normalizeManifest(raw);
  const mainFile = await resolvePluginFile(pluginDir, manifest.main, 'main', MAX_MAIN_BYTES);
  const styleFiles = [];
  let totalStyles = 0;
  for (const style of manifest.styles) {
    const file = await resolvePluginFile(pluginDir, style, 'style', MAX_STYLE_BYTES);
    styleFiles.push(file);
    const size = (await lstatSafe(file)).size;
    totalStyles += size;
    if (totalStyles > MAX_STYLES_BYTES) throw new Error('style files are too large in total (max 1 MB)');
  }
  return { manifest, mainFile, styleFiles };
}

async function readManifestMetadata(pluginDir) {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(pluginDir, MANIFEST_FILE), 'utf8'));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function makeInvalidRecord(dirName, raw, error) {
  const meta = raw && typeof raw === 'object' ? raw : {};
  const id = typeof meta.id === 'string' && PLUGIN_ID_PATTERN.test(meta.id.trim()) ? meta.id.trim() : dirName;
  return {
    id,
    dirName,
    name: typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim().slice(0, 80) : dirName,
    version: typeof meta.version === 'string' ? meta.version.trim().slice(0, 64) : '',
    description: typeof meta.description === 'string' ? meta.description.trim().slice(0, 500) : '',
    author: typeof meta.author === 'string' ? meta.author.trim().slice(0, 80) : '',
    homepage: typeof meta.homepage === 'string' && /^https?:\/\//i.test(meta.homepage.trim()) ? meta.homepage.trim().slice(0, 300) : '',
    apiVersion: Number.isInteger(meta.apiVersion) ? meta.apiVersion : null,
    valid: false,
    enabled: false,
    status: 'invalid',
    error,
  };
}

function normalizeZipName(name) {
  if (typeof name !== 'string' || !name) throw new Error('ZIP archive contains an empty file name');
  if (name.includes('\0') || name.includes('\\')) throw new Error(`Unsafe ZIP entry name: ${name}`);
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) throw new Error(`Unsafe ZIP entry name: ${name}`);
  const isDirectory = name.endsWith('/');
  const clean = isDirectory ? name.slice(0, -1) : name;
  const segments = clean.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new Error(`Unsafe ZIP entry name: ${name}`);
  }
  if (segments.some((segment) => segment.startsWith('.'))) {
    throw new Error(`Hidden files are not allowed in plugin archives: ${name}`);
  }
  return { name: clean, directory: isDirectory };
}

// Minimal ZIP reader (stored + deflate, no ZIP64). Returns [{ name, data }].
function readZipEntries(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buffer.length < 22) throw new Error('Not a ZIP archive');
  let eocd = -1;
  const lower = Math.max(0, buffer.length - 22 - 0xffff);
  for (let i = buffer.length - 22; i >= lower; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a ZIP archive (end of central directory not found)');
  const diskNumber = buffer.readUInt16LE(eocd + 4);
  const centralDisk = buffer.readUInt16LE(eocd + 6);
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (diskNumber !== 0 || centralDisk !== 0) throw new Error('Multi-disk ZIP archives are not supported');
  if (entryCount === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) throw new Error('ZIP64 archives are not supported');
  if (entryCount > MAX_ZIP_FILES + 64) throw new Error(`ZIP archive has too many entries (max ${MAX_ZIP_FILES} files)`);
  if (centralOffset + centralSize > buffer.length) throw new Error('Invalid ZIP central directory');
  const files = [];
  const seen = new Set();
  let position = centralOffset;
  let totalBytes = 0;
  for (let i = 0; i < entryCount; i++) {
    if (position + 46 > buffer.length || buffer.readUInt32LE(position) !== 0x02014b50) throw new Error('Invalid ZIP central directory');
    const flags = buffer.readUInt16LE(position + 8);
    const method = buffer.readUInt16LE(position + 10);
    const crc = buffer.readUInt32LE(position + 16);
    const compressedSize = buffer.readUInt32LE(position + 20);
    const uncompressedSize = buffer.readUInt32LE(position + 24);
    const nameLength = buffer.readUInt16LE(position + 28);
    const extraLength = buffer.readUInt16LE(position + 30);
    const commentLength = buffer.readUInt16LE(position + 32);
    const localOffset = buffer.readUInt32LE(position + 42);
    if (position + 46 + nameLength + extraLength + commentLength > buffer.length) throw new Error('Invalid ZIP central directory entry');
    const rawName = buffer.subarray(position + 46, position + 46 + nameLength).toString('utf8');
    position += 46 + nameLength + extraLength + commentLength;
    if (flags & 1) throw new Error('Encrypted ZIP entries are not supported');
    if (method !== 0 && method !== 8) throw new Error(`Unsupported ZIP compression method: ${method}`);
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) throw new Error('ZIP64 archives are not supported');
    const entry = normalizeZipName(rawName);
    if (entry.directory) continue;
    if (seen.has(entry.name)) throw new Error(`Duplicate ZIP entry: ${entry.name}`);
    seen.add(entry.name);
    if (files.length >= MAX_ZIP_FILES) throw new Error(`ZIP archive has too many files (max ${MAX_ZIP_FILES})`);
    totalBytes += uncompressedSize;
    if (uncompressedSize > MAX_EXTRACTED_BYTES || totalBytes > MAX_EXTRACTED_BYTES) {
      throw new Error('ZIP archive expands to more than the allowed 16 MB');
    }
    if (compressedSize > MAX_ZIP_BYTES) throw new Error('ZIP entry is too large');
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('Invalid ZIP local file header');
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    if (dataStart + compressedSize > buffer.length) throw new Error(`ZIP data is truncated: ${entry.name}`);
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) {
      if (compressedSize !== uncompressedSize) throw new Error(`ZIP size mismatch: ${entry.name}`);
      data = Buffer.from(raw);
    } else {
      try {
        data = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(uncompressedSize, 1) });
      } catch (error) {
        throw new Error(`Could not decompress ${entry.name}: ${messageOf(error)}`);
      }
    }
    if (data.length !== uncompressedSize) throw new Error(`ZIP size mismatch: ${entry.name}`);
    if (crc32(data) !== crc) throw new Error(`ZIP CRC mismatch: ${entry.name}`);
    files.push({ name: entry.name, data });
  }
  if (!files.length) throw new Error('ZIP archive contains no files');
  return files;
}

function builtinArchivePath(baseDir, download) {
  if (typeof download !== 'string' || !download || download.length > 512) throw new Error('Invalid built-in plugin download path');
  if (download.includes('\\') || download.includes('\0') || download.startsWith('/') || /^[A-Za-z]:/.test(download) || download.includes('?') || download.includes('#')) {
    throw new Error('Invalid built-in plugin download path');
  }
  const segments = download.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) throw new Error('Invalid built-in plugin download path');
  const target = path.join(baseDir, ...segments);
  if (!isInside(baseDir, target) && target !== baseDir) throw new Error('Built-in plugin download path escapes the store folder');
  return target;
}

function normalizeCatalog(raw, options) {
  const { builtin, sourceUrl, baseDir } = options;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Store catalog must be a JSON object');
  if (raw.schemaVersion !== 1) throw new Error('Unsupported store catalog schemaVersion (expected 1)');
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name || name.length > 100) throw new Error('Store catalog is missing a name (max 100 characters)');
  if (!Array.isArray(raw.plugins)) throw new Error('Store catalog plugins must be an array');
  const warnings = [];
  const plugins = [];
  if (raw.plugins.length > MAX_CATALOG_PLUGINS) warnings.push(`Catalog has more than ${MAX_CATALOG_PLUGINS} plugins; extra entries were ignored`);
  const considered = raw.plugins.slice(0, MAX_CATALOG_PLUGINS);
  for (let index = 0; index < considered.length; index++) {
    const entry = considered[index];
    try {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Entry must be an object');
      const id = typeof entry.id === 'string' ? entry.id.trim() : '';
      if (!PLUGIN_ID_PATTERN.test(id)) throw new Error('Invalid plugin id');
      const pluginName = typeof entry.name === 'string' ? entry.name.trim() : '';
      if (!pluginName || pluginName.length > 80) throw new Error('Invalid plugin name');
      const version = typeof entry.version === 'string' ? entry.version.trim() : '';
      if (!VERSION_PATTERN.test(version)) throw new Error('Invalid plugin version');
      const download = typeof entry.download === 'string' ? entry.download.trim() : '';
      if (!download || download.length > 2048) throw new Error('Missing download URL');
      let digest = '';
      if (entry.sha256 !== undefined && entry.sha256 !== null && entry.sha256 !== '') {
        if (typeof entry.sha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(entry.sha256.trim())) throw new Error('sha256 must be 64 hex characters');
        digest = entry.sha256.trim().toLowerCase();
      }
      const description = typeof entry.description === 'string' ? entry.description.trim().slice(0, 500) : '';
      const author = typeof entry.author === 'string' ? entry.author.trim().slice(0, 80) : '';
      let homepage = '';
      if (entry.homepage !== undefined && entry.homepage !== null && entry.homepage !== '') {
        if (typeof entry.homepage !== 'string' || entry.homepage.length > 300) throw new Error('Invalid homepage');
        const parsed = new URL(entry.homepage.trim());
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('Invalid homepage');
        homepage = parsed.toString();
      }
      let installable = true;
      let error = null;
      if (builtin) {
        try {
          const target = builtinArchivePath(baseDir, download);
          if (!isInside(baseDir, target)) throw new Error('Invalid built-in plugin download path');
        } catch (problem) {
          installable = false;
          error = messageOf(problem);
        }
      } else {
        try {
          const resolved = new URL(download, sourceUrl);
          if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') throw new Error('Download URL must use http or https');
        } catch (problem) {
          installable = false;
          error = problem && problem.message === 'Download URL must use http or https' ? problem.message : 'Download URL must be a valid http(s) URL';
        }
      }
      plugins.push({ id, name: pluginName, version, description, author, homepage, download, sha256: digest, installable, error });
    } catch (problem) {
      warnings.push(`Catalog entry ${index + 1} was skipped: ${messageOf(problem)}`);
    }
  }
  const counts = new Map();
  for (const plugin of plugins) counts.set(plugin.id, (counts.get(plugin.id) || 0) + 1);
  for (const plugin of plugins) {
    if (counts.get(plugin.id) > 1) {
      plugin.installable = false;
      plugin.error = plugin.error || 'Duplicate plugin id in store catalog';
    }
  }
  return { name, plugins, warnings };
}


function normalizeHttpRequest(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    throw new Error('Plugin HTTP request must be an object');
  }
  if (typeof request.url !== 'string' || !request.url.trim()) throw new Error('Plugin HTTP request requires a URL');
  const rawUrl = request.url.trim();
  if (rawUrl.length > MAX_HTTP_URL_LENGTH) throw new Error('Plugin HTTP URL is too long');
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Plugin HTTP URL is invalid');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Plugin HTTP requests support only http and https URLs');
  }
  if (parsed.username || parsed.password) throw new Error('Plugin HTTP URL must not include credentials');
  const method = request.method === undefined ? 'POST' : String(request.method).toUpperCase();
  if (!HTTP_METHODS.has(method)) throw new Error('Plugin HTTP method must be GET or POST');
  const headers = {};
  if (request.headers !== undefined) {
    if (!request.headers || typeof request.headers !== 'object' || Array.isArray(request.headers)) {
      throw new Error('Plugin HTTP headers must be an object of strings');
    }
    let names = 0;
    let totalBytes = 0;
    for (const [name, value] of Object.entries(request.headers)) {
      if (++names > MAX_HTTP_HEADERS) throw new Error('Plugin HTTP request has too many headers (max ' + MAX_HTTP_HEADERS + ')');
      if (typeof value !== 'string') throw new Error('Plugin HTTP header values must be strings');
      if (!HTTP_HEADER_NAME_PATTERN.test(name)) throw new Error('Plugin HTTP header name is invalid');
      const lower = name.toLowerCase();
      if (FORBIDDEN_HTTP_HEADERS.has(lower)) throw new Error('Plugin HTTP header "' + lower + '" is not allowed');
      if (/[\r\n\0]/.test(value)) throw new Error('Plugin HTTP header values must not contain line breaks');
      if (Object.prototype.hasOwnProperty.call(headers, lower)) throw new Error('Duplicate plugin HTTP header: ' + lower);
      totalBytes += Buffer.byteLength(name + ': ' + value + '\r\n');
      if (totalBytes > MAX_HTTP_HEADER_BYTES) throw new Error('Plugin HTTP headers are too large');
      headers[lower] = value;
    }
  }
  let body;
  if (request.body !== undefined && request.body !== null) {
    if (typeof request.body !== 'string') throw new Error('Plugin HTTP body must be a string');
    if (method === 'GET') throw new Error('Plugin HTTP GET requests cannot include a body');
    if (Buffer.byteLength(request.body, 'utf8') > MAX_HTTP_REQUEST_BYTES) {
      throw new Error('Plugin HTTP request body is too large (max 2 MB)');
    }
    body = request.body;
  }
  let timeoutMs = DEFAULT_HTTP_TIMEOUT_MS;
  if (request.timeoutMs !== undefined) {
    if (!Number.isInteger(request.timeoutMs) || request.timeoutMs < MIN_HTTP_TIMEOUT_MS || request.timeoutMs > MAX_HTTP_TIMEOUT_MS) {
      throw new Error('Plugin HTTP timeout must be an integer between ' + MIN_HTTP_TIMEOUT_MS + ' and ' + MAX_HTTP_TIMEOUT_MS + ' ms');
    }
    timeoutMs = request.timeoutMs;
  }
  return { url: parsed.toString(), method, headers, body, timeoutMs };
}

function pluginHttpError(pending, error) {
  if (pending.cancelled) return new Error('The plugin HTTP request was cancelled');
  if (pending.timedOut || (error && (error.name === 'AbortError' || error.name === 'TimeoutError'))) {
    return new Error('The plugin HTTP request timed out');
  }
  return new Error('The plugin HTTP request failed: ' + messageOf(error));
}

async function fetchBytes(fetchImpl, url, options = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('No fetch implementation is available for online plugin stores');
  const { maxBytes = MAX_ZIP_BYTES, timeoutMs = DOWNLOAD_TIMEOUT_MS } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try {
      response = await fetchImpl(url, { signal: controller.signal, redirect: 'follow' });
    } catch (error) {
      if (error && (error.name === 'AbortError' || error.name === 'TimeoutError')) throw new Error('The request timed out');
      throw new Error(`Could not download ${url}: ${messageOf(error)}`);
    }
    if (!response || typeof response.ok !== 'boolean') throw new Error('The remote server returned an invalid response');
    if (!response.ok) throw new Error(`The remote server returned HTTP ${response.status}`);
    const declared = response.headers && typeof response.headers.get === 'function' ? Number(response.headers.get('content-length')) : NaN;
    if (Number.isFinite(declared) && declared > maxBytes) throw new Error(`The download is too large (max ${Math.round(maxBytes / 1024 / 1024 * 10) / 10} MB)`);
    let arrayBuffer;
    try {
      arrayBuffer = await response.arrayBuffer();
    } catch (error) {
      if (error && (error.name === 'AbortError' || error.name === 'TimeoutError')) throw new Error('The download timed out');
      throw new Error(`Could not read the download: ${messageOf(error)}`);
    }
    const buffer = Buffer.from(arrayBuffer);
    if (buffer.length > maxBytes) throw new Error(`The download is too large (max ${Math.round(maxBytes / 1024 / 1024 * 10) / 10} MB)`);
    return buffer;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeSharedAiConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('AI config must be a JSON object');
  }
  let json;
  try {
    json = JSON.stringify(value);
  } catch {
    throw new Error('AI config must be JSON-serializable');
  }
  if (json === undefined) throw new Error('AI config must be JSON-serializable');
  if (Buffer.byteLength(json) > MAX_AI_CONFIG_BYTES) {
    throw new Error('AI config is too large (max 16 KB)');
  }
  return JSON.parse(json);
}

function createPluginHost(options) {
  const {
    root,
    dataDir,
    builtinCatalogPath,
    fetchImpl = globalThis.fetch ? globalThis.fetch.bind(globalThis) : null,
    openFolderImpl = null,
  } = options || {};
  if (!root || typeof root !== 'string') throw new Error('createPluginHost requires a root directory');
  if (!dataDir || typeof dataDir !== 'string') throw new Error('createPluginHost requires a dataDir');
  const pluginRoot = path.resolve(root);
  const hostDataDir = path.resolve(dataDir);
  const localPluginDir = path.join(pluginRoot, LOCAL_PLUGIN_FOLDER);
  const stateFile = path.join(hostDataDir, 'plugins-state.json');
  const builtinFilePath = builtinCatalogPath ? path.resolve(builtinCatalogPath) : '';
  const builtinBaseDir = builtinFilePath ? path.dirname(builtinFilePath) : '';

  let state = null;
  let tail = Promise.resolve();
  const httpControllers = new Map();

  function runExclusive(task) {
    const result = tail.then(task, task);
    tail = result.then(() => undefined, () => undefined);
    return result;
  }

  async function loadState() {
    if (state) return state;
    let raw = null;
    try {
      raw = JSON.parse(await fs.readFile(stateFile, 'utf8'));
    } catch (error) {
      if (!error || error.code !== 'ENOENT') console.warn('[ofmp plugins] Could not read plugin state:', messageOf(error));
    }
    const clean = { enabled: {}, storeSource: '', storage: {}, aiConfig: null, agreement: null };
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      if (raw.agreement && typeof raw.agreement === 'object' && !Array.isArray(raw.agreement)) {
        const version = raw.agreement.version;
        const acceptedAt = raw.agreement.acceptedAt;
        if (Number.isInteger(version) && version >= 1 && typeof acceptedAt === 'string' &&
            acceptedAt.length > 0 && acceptedAt.length <= 64 && Number.isFinite(Date.parse(acceptedAt))) {
          clean.agreement = { version, acceptedAt };
        }
      }
      if (raw.aiConfig && typeof raw.aiConfig === 'object' && !Array.isArray(raw.aiConfig)) {
        try { clean.aiConfig = normalizeSharedAiConfig(raw.aiConfig); } catch { /* ignore invalid persisted AI config */ }
      }
      if (raw.enabled && typeof raw.enabled === 'object' && !Array.isArray(raw.enabled)) {
        for (const [id, value] of Object.entries(raw.enabled)) {
          if (PLUGIN_ID_PATTERN.test(id) && typeof value === 'boolean') clean.enabled[id] = value;
        }
      }
      if (typeof raw.storeSource === 'string' && raw.storeSource.trim()) {
        try { clean.storeSource = normalizeStoreSource(raw.storeSource); } catch { /* ignore invalid persisted URL */ }
      }
      if (raw.storage && typeof raw.storage === 'object' && !Array.isArray(raw.storage)) {
        for (const [id, bucket] of Object.entries(raw.storage)) {
          if (!PLUGIN_ID_PATTERN.test(id) || !bucket || typeof bucket !== 'object' || Array.isArray(bucket)) continue;
          const cleanBucket = {};
          for (const [key, value] of Object.entries(bucket)) {
            if (!STORE_KEY_PATTERN.test(key) || Object.keys(cleanBucket).length >= MAX_STORAGE_KEYS) continue;
            let json;
            try { json = JSON.stringify(value); } catch { continue; }
            if (json === undefined || Buffer.byteLength(json) > MAX_STORAGE_VALUE_BYTES) continue;
            cleanBucket[key] = JSON.parse(json);
          }
          clean.storage[id] = cleanBucket;
        }
      }
    }
    state = clean;
    return state;
  }

  async function saveState() {
    await fs.mkdir(hostDataDir, { recursive: true });
    const text = JSON.stringify(state, null, 2);
    const temp = `${stateFile}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(temp, text, 'utf8');
    try {
      await fs.rename(temp, stateFile);
    } catch (error) {
      await fs.rm(temp, { force: true }).catch(() => {});
      throw error;
    }
  }

  function agreementSnapshot() {
    return {
      version: PLUGIN_AGREEMENT_VERSION,
      acceptedVersion: state.agreement ? state.agreement.version : 0,
      acceptedAt: state.agreement ? state.agreement.acceptedAt : null,
    };
  }

  async function scanInternal() {
    await loadState();
    const summary = { root: pluginRoot, localPluginDir, directoryError: null, plugins: [] };
    try {
      await fs.mkdir(localPluginDir, { recursive: true });
    } catch (error) {
      summary.directoryError = `Local-plugin folder is unavailable: ${messageOf(error)}`;
      return summary;
    }
    let dirents;
    try {
      dirents = await fs.readdir(localPluginDir, { withFileTypes: true });
    } catch (error) {
      summary.directoryError = `Could not read Local-plugin: ${messageOf(error)}`;
      return summary;
    }
    dirents.sort((a, b) => a.name.localeCompare(b.name));
    for (const dirent of dirents) {
      if (!dirent.isDirectory() || dirent.isSymbolicLink()) continue;
      if (!dirent.name || dirent.name.startsWith('.')) continue;
      const dir = path.join(localPluginDir, dirent.name);
      const manifestPath = path.join(dir, MANIFEST_FILE);
      let manifestStat;
      try {
        manifestStat = await lstatSafe(manifestPath);
      } catch (error) {
        const raw = await readManifestMetadata(dir);
        summary.plugins.push(makeInvalidRecord(dirent.name, raw, `plugin.json cannot be read: ${messageOf(error)}`));
        continue;
      }
      if (!manifestStat) continue;
      try {
        const validation = await validatePluginDirectory(dir);
        const manifest = validation.manifest;
        summary.plugins.push({
          id: manifest.id,
          dirName: dirent.name,
          name: manifest.name,
          version: manifest.version,
          description: manifest.description,
          author: manifest.author,
          homepage: manifest.homepage,
          apiVersion: manifest.apiVersion,
          valid: true,
          enabled: true,
          status: 'enabled',
          error: null,
        });
      } catch (error) {
        const raw = await readManifestMetadata(dir);
        summary.plugins.push(makeInvalidRecord(dirent.name, raw, messageOf(error)));
      }
    }
    // Any two folders that claim the same id are ambiguous, including a
    // broken folder that still declares a readable id. Keeping a valid one
    // runnable next to it would make id-keyed state (commands, storage,
    // enable flags and installs) refer to the wrong plugin.
    const groups = new Map();
    for (const record of summary.plugins) {
      if (!groups.has(record.id)) groups.set(record.id, []);
      groups.get(record.id).push(record);
    }
    for (const [id, group] of groups) {
      if (group.length < 2) continue;
      const folders = group.map((record) => record.dirName).join(', ');
      for (const record of group) {
        const previous = record.error;
        record.valid = false;
        record.enabled = false;
        record.status = 'invalid';
        record.error = previous || `Duplicate plugin id "${id}" in Local-plugin (folders: ${folders})`;
      }
    }
    for (const record of summary.plugins) {
      if (!record.valid) continue;
      record.enabled = state.enabled[record.id] !== false;
      record.status = record.enabled ? 'enabled' : 'disabled';
    }
    summary.plugins.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return summary;
  }

  async function uniquePluginFolder(id) {
    const names = new Set((await fs.readdir(localPluginDir)).map((name) => name.toLowerCase()));
    let candidate = WINDOWS_RESERVED_PATTERN.test(id) ? `${id}-plugin` : id;
    if (!names.has(candidate.toLowerCase())) return candidate;
    for (let suffix = 2; suffix < 10000; suffix++) {
      const next = `${WINDOWS_RESERVED_PATTERN.test(id) ? `${id}-plugin` : id}-${suffix}`;
      if (!names.has(next.toLowerCase())) return next;
    }
    throw new Error('Could not find a free folder name for the plugin');
  }

  async function getStoreInternal() {
    await loadState();
    const source = state.storeSource || '';
    const builtin = !source;
    const result = { source, builtin, catalog: null, error: null };
    try {
      let raw;
      if (builtin) {
        if (!builtinFilePath) throw new Error('No built-in plugin store is configured');
        let text;
        try {
          text = await fs.readFile(builtinFilePath, 'utf8');
        } catch (error) {
          throw new Error(`Could not read the built-in plugin store: ${messageOf(error)}`);
        }
        if (Buffer.byteLength(text) > MAX_CATALOG_BYTES) throw new Error('The plugin store catalog is too large');
        try { raw = JSON.parse(text); } catch (error) { throw new Error(`Plugin store catalog is not valid JSON: ${messageOf(error)}`); }
        result.catalog = normalizeCatalog(raw, { builtin: true, sourceUrl: '', baseDir: builtinBaseDir });
      } else {
        const buffer = await fetchBytes(fetchImpl, source, { maxBytes: MAX_CATALOG_BYTES, timeoutMs: DOWNLOAD_TIMEOUT_MS });
        let parsed;
        try { parsed = JSON.parse(buffer.toString('utf8')); } catch (error) { throw new Error(`Plugin store catalog is not valid JSON: ${messageOf(error)}`); }
        result.catalog = normalizeCatalog(parsed, { builtin: false, sourceUrl: source, baseDir: null });
      }
    } catch (error) {
      result.error = messageOf(error);
    }
    return result;
  }

  async function installInternal(id) {
    if (typeof id !== 'string' || !PLUGIN_ID_PATTERN.test(id)) throw new Error('Invalid plugin id');
    const store = await getStoreInternal();
    if (store.error || !store.catalog) throw new Error(store.error || 'Plugin store catalog is unavailable');
    const entry = store.catalog.plugins.find((plugin) => plugin.id === id);
    if (!entry) throw new Error(`Plugin "${id}" was not found in the plugin store`);
    if (!entry.installable) throw new Error(entry.error || 'Plugin is not installable');
    let zipBuffer;
    if (store.builtin) {
      const archivePath = builtinArchivePath(builtinBaseDir, entry.download);
      let stat;
      try {
        stat = await lstatSafe(archivePath);
      } catch (error) {
        throw new Error(`Could not read the store archive: ${messageOf(error)}`);
      }
      if (!stat || !stat.isFile()) throw new Error(`Store archive is missing: ${entry.download}`);
      if (stat.size > MAX_ZIP_BYTES) throw new Error('Plugin archive is too large (max 16 MB)');
      let realBase;
      let realArchive;
      try {
        realBase = await fs.realpath(builtinBaseDir);
        realArchive = await fs.realpath(archivePath);
      } catch (error) {
        throw new Error(`Could not resolve the store archive: ${messageOf(error)}`);
      }
      if (!isInside(realBase, realArchive)) throw new Error('Store archive must stay inside the built-in store folder');
      zipBuffer = await fs.readFile(realArchive);
    } else {
      let downloadUrl;
      try {
        downloadUrl = new URL(entry.download, store.source);
      } catch {
        throw new Error('Plugin download URL is invalid');
      }
      if (downloadUrl.protocol !== 'http:' && downloadUrl.protocol !== 'https:') throw new Error('Plugin download URL must use http or https');
      zipBuffer = await fetchBytes(fetchImpl, downloadUrl.toString(), { maxBytes: MAX_ZIP_BYTES, timeoutMs: DOWNLOAD_TIMEOUT_MS });
    }
    if (zipBuffer.length > MAX_ZIP_BYTES) throw new Error('Plugin archive is too large (max 16 MB)');
    if (entry.sha256) {
      const actual = sha256(zipBuffer);
      if (actual !== entry.sha256) throw new Error(`SHA-256 mismatch for ${id}: expected ${entry.sha256}, got ${actual}`);
    }

    await loadState();
    const before = await scanInternal();
    const sameId = before.plugins.filter((record) => record.id === id);
    const broken = sameId.find((record) => !record.valid);
    if (broken) {
      throw new Error(`A plugin folder with id "${id}" is invalid (folder "${broken.dirName}"); remove or repair it before installing`);
    }
    if (sameId.length > 1) throw new Error(`Multiple plugins in Local-plugin use id "${id}"; remove the duplicates first`);
    const existingPlugin = sameId[0] || null;
    const folderName = existingPlugin ? existingPlugin.dirName : await uniquePluginFolder(id);
    if (typeof folderName !== 'string' || !folderName || folderName.includes('/') || folderName.includes('\\') || folderName === '.' || folderName === '..') {
      throw new Error('Invalid plugin target folder');
    }
    const destination = path.join(localPluginDir, folderName);
    if (path.dirname(destination) !== localPluginDir) throw new Error('Plugin target folder escapes Local-plugin');

    const files = readZipEntries(zipBuffer);
    let stageRoot = null;
    try {
      stageRoot = await fs.mkdtemp(path.join(localPluginDir, '.ofmp-staging-'));
      const stagePluginDir = path.join(stageRoot, 'plugin');
      await fs.mkdir(stagePluginDir, { recursive: true });
      for (const file of files) {
        const target = path.join(stagePluginDir, ...file.name.split('/'));
        if (!isInside(stagePluginDir, target)) throw new Error(`Unsafe ZIP entry name: ${file.name}`);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, file.data, { flag: 'wx' });
      }
      const validation = await validatePluginDirectory(stagePluginDir);
      if (validation.manifest.id !== entry.id) {
        throw new Error(`Plugin archive id "${validation.manifest.id}" does not match store id "${entry.id}"`);
      }
      if (validation.manifest.version !== entry.version) {
        throw new Error(`Plugin archive version "${validation.manifest.version}" does not match store version "${entry.version}"`);
      }
      const destinationStat = await lstatSafe(destination);
      if (destinationStat && (!destinationStat.isDirectory() || destinationStat.isSymbolicLink())) {
        throw new Error(`Cannot replace ${folderName}: the existing path is not a normal folder`);
      }
      const backup = path.join(stageRoot, 'previous');
      let movedOld = false;
      if (existingPlugin && destinationStat) {
        await fs.rename(destination, backup);
        movedOld = true;
      }
      try {
        await fs.rename(stagePluginDir, destination);
      } catch (error) {
        if (movedOld) await fs.rename(backup, destination).catch(() => {});
        throw error;
      }
      if (!existingPlugin) state.enabled[id] = true;
      await saveState();
      const after = await scanInternal();
      const record = after.plugins.find((item) => item.valid && item.id === id && item.dirName === folderName)
        || after.plugins.find((item) => item.id === id);
      if (!record) throw new Error('The installed plugin did not appear in Local-plugin');
      return { plugin: record, updated: Boolean(existingPlugin), list: after };
    } finally {
      if (stageRoot) await fs.rm(stageRoot, { recursive: true, force: true }).catch(() => {});
    }
  }

  return {
    root: pluginRoot,
    localPluginDir,

    list() {
      return runExclusive(() => scanInternal());
    },

    setEnabled(id, enabled) {
      return runExclusive(async () => {
        if (typeof id !== 'string' || !PLUGIN_ID_PATTERN.test(id)) throw new Error('Invalid plugin id');
        await loadState();
        const before = await scanInternal();
        const record = before.plugins.find((item) => item.valid && item.id === id);
        if (!record) throw new Error(`Plugin "${id}" is not available`);
        state.enabled[id] = Boolean(enabled);
        await saveState();
        return scanInternal();
      });
    },

    getBundle(id) {
      return runExclusive(async () => {
        if (typeof id !== 'string' || !PLUGIN_ID_PATTERN.test(id)) throw new Error('Invalid plugin id');
        const summary = await scanInternal();
        const record = summary.plugins.find((item) => item.id === id);
        if (!record) throw new Error(`Plugin "${id}" was not found`);
        if (!record.valid) throw new Error(record.error || 'Plugin is invalid');
        if (!record.enabled) throw new Error(`Plugin "${id}" is disabled`);
        const directory = path.join(localPluginDir, record.dirName);
        const validation = await validatePluginDirectory(directory);
        if (validation.manifest.id !== record.id) throw new Error('Plugin manifest changed while loading; rescan the plugin folder');
        const code = await fs.readFile(validation.mainFile, 'utf8');
        if (Buffer.byteLength(code) > MAX_MAIN_BYTES) throw new Error('Plugin main file is too large (max 1 MB)');
        const styles = [];
        for (const styleFile of validation.styleFiles) {
          const css = await fs.readFile(styleFile, 'utf8');
          if (Buffer.byteLength(css) > MAX_STYLE_BYTES) throw new Error('Plugin style file is too large (max 256 KB)');
          styles.push(css);
        }
        return { id: record.id, manifest: validation.manifest, code, styles };
      });
    },

    openFolder() {
      return runExclusive(async () => {
        await fs.mkdir(localPluginDir, { recursive: true });
        if (typeof openFolderImpl === 'function') {
          const problem = await openFolderImpl(localPluginDir);
          if (typeof problem === 'string' && problem) throw new Error(`Could not open Local-plugin: ${problem}`);
        }
        return { path: localPluginDir };
      });
    },

    store() {
      return runExclusive(() => getStoreInternal());
    },

    setStoreSource(url) {
      return runExclusive(async () => {
        await loadState();
        state.storeSource = normalizeStoreSource(url);
        await saveState();
        return getStoreInternal();
      });
    },

    install(id) {
      return runExclusive(() => installInternal(id));
    },

    agreementGet() {
      return runExclusive(async () => {
        await loadState();
        return agreementSnapshot();
      });
    },

    agreementAccept() {
      return runExclusive(async () => {
        await loadState();
        state.agreement = { version: PLUGIN_AGREEMENT_VERSION, acceptedAt: new Date().toISOString() };
        await saveState();
        return agreementSnapshot();
      });
    },

    httpRequest(id, request, requestId) {
      if (typeof id !== 'string' || !PLUGIN_ID_PATTERN.test(id)) throw new Error('Invalid plugin id');
      if (requestId !== undefined && (typeof requestId !== 'string' || !HTTP_REQUEST_ID_PATTERN.test(requestId))) {
        throw new Error('Invalid plugin HTTP request id');
      }
      return (async () => {
        const normalized = normalizeHttpRequest(request);
        if (typeof fetchImpl !== 'function') throw new Error('No fetch implementation is available for plugin HTTP requests');
        const key = requestId === undefined ? null : id + '\u0000' + requestId;
        if (key && httpControllers.has(key)) throw new Error('Plugin HTTP request id is already in use');
        const controller = new AbortController();
        const pending = { controller, timedOut: false, cancelled: false };
        const timer = setTimeout(() => {
          pending.timedOut = true;
          controller.abort();
        }, normalized.timeoutMs);
        if (key) httpControllers.set(key, pending);
        try {
          let response;
          try {
            response = await fetchImpl(normalized.url, {
              method: normalized.method,
              headers: normalized.headers,
              body: normalized.method === 'GET' ? undefined : normalized.body,
              signal: controller.signal,
              redirect: 'error',
            });
          } catch (error) {
            throw pluginHttpError(pending, error);
          }
          if (!response || typeof response.ok !== 'boolean') throw new Error('The plugin HTTP server returned an invalid response');
          const declared = response.headers && typeof response.headers.get === 'function'
            ? Number(response.headers.get('content-length'))
            : NaN;
          if (Number.isFinite(declared) && declared > MAX_HTTP_RESPONSE_BYTES) {
            throw new Error('Plugin HTTP response is too large (max 8 MB)');
          }
          let arrayBuffer;
          try {
            arrayBuffer = await response.arrayBuffer();
          } catch (error) {
            throw pluginHttpError(pending, error);
          }
          const buffer = Buffer.from(arrayBuffer);
          if (buffer.length > MAX_HTTP_RESPONSE_BYTES) throw new Error('Plugin HTTP response is too large (max 8 MB)');
          return {
            ok: Boolean(response.ok),
            status: Number.isFinite(response.status) ? response.status : 0,
            statusText: typeof response.statusText === 'string' ? response.statusText : '',
            contentType: response.headers && typeof response.headers.get === 'function'
              ? String(response.headers.get('content-type') || '')
              : '',
            body: buffer.toString('utf8'),
          };
        } finally {
          clearTimeout(timer);
          if (key) httpControllers.delete(key);
        }
      })();
    },

    aiConfigGet() {
      return runExclusive(async () => {
        await loadState();
        return state.aiConfig ? JSON.parse(JSON.stringify(state.aiConfig)) : null;
      });
    },

    aiConfigSet(value) {
      return runExclusive(async () => {
        const config = normalizeSharedAiConfig(value);
        await loadState();
        state.aiConfig = config;
        await saveState();
        return true;
      });
    },

    httpAbort(id, requestId) {
      if (typeof id !== 'string' || !PLUGIN_ID_PATTERN.test(id)) throw new Error('Invalid plugin id');
      if (typeof requestId !== 'string' || !HTTP_REQUEST_ID_PATTERN.test(requestId)) {
        throw new Error('Invalid plugin HTTP request id');
      }
      const key = id + '\u0000' + requestId;
      const pending = httpControllers.get(key);
      if (!pending) return false;
      httpControllers.delete(key);
      pending.cancelled = true;
      pending.controller.abort();
      return true;
    },

    storageGet(id, key) {
      return runExclusive(async () => {
        if (typeof id !== 'string' || !PLUGIN_ID_PATTERN.test(id)) throw new Error('Invalid plugin id');
        if (typeof key !== 'string' || !STORE_KEY_PATTERN.test(key)) throw new Error('Invalid storage key');
        await loadState();
        const bucket = state.storage[id];
        if (!bucket || !Object.prototype.hasOwnProperty.call(bucket, key)) return null;
        return bucket[key];
      });
    },

    storageSet(id, key, value) {
      return runExclusive(async () => {
        if (typeof id !== 'string' || !PLUGIN_ID_PATTERN.test(id)) throw new Error('Invalid plugin id');
        if (typeof key !== 'string' || !STORE_KEY_PATTERN.test(key)) throw new Error('Invalid storage key');
        let json;
        try {
          json = JSON.stringify(value);
        } catch {
          throw new Error('Plugin storage values must be JSON-serializable');
        }
        if (json === undefined) throw new Error('Plugin storage values must be JSON-serializable');
        if (Buffer.byteLength(json) > MAX_STORAGE_VALUE_BYTES) throw new Error('Plugin storage value is too large (max 16 KB)');
        await loadState();
        const bucket = { ...(state.storage[id] || {}) };
        if (!Object.prototype.hasOwnProperty.call(bucket, key) && Object.keys(bucket).length >= MAX_STORAGE_KEYS) {
          throw new Error(`Plugin storage supports at most ${MAX_STORAGE_KEYS} keys`);
        }
        bucket[key] = JSON.parse(json);
        if (Buffer.byteLength(JSON.stringify(bucket)) > MAX_STORAGE_TOTAL_BYTES) throw new Error('Plugin storage is too large (max 64 KB per plugin)');
        state.storage = { ...state.storage, [id]: bucket };
        await saveState();
        return true;
      });
    },

    storageRemove(id, key) {
      return runExclusive(async () => {
        if (typeof id !== 'string' || !PLUGIN_ID_PATTERN.test(id)) throw new Error('Invalid plugin id');
        if (typeof key !== 'string' || !STORE_KEY_PATTERN.test(key)) throw new Error('Invalid storage key');
        await loadState();
        const bucket = state.storage[id];
        if (!bucket || !Object.prototype.hasOwnProperty.call(bucket, key)) return false;
        const next = { ...bucket };
        delete next[key];
        if (Object.keys(next).length) state.storage = { ...state.storage, [id]: next };
        else {
          const rest = { ...state.storage };
          delete rest[id];
          state.storage = rest;
        }
        await saveState();
        return true;
      });
    },
  };
}

module.exports = {
  createPluginHost,
  PLUGIN_API_VERSION,
  PLUGIN_AGREEMENT_VERSION,
  MAX_COMMANDS,
  PLUGIN_ID_PATTERN,
  _test: {
    crc32,
    sha256,
    normalizeManifest,
    validatePluginDirectory,
    readZipEntries,
    normalizeZipName,
    normalizeCatalog,
    normalizeStoreSource,
    normalizeRelativeAssetPath,
    normalizeHttpRequest,
  },
};
