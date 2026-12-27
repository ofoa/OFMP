const fs = require('node:fs');
const files = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { deflateRawSync, inflateRawSync } = require('node:zlib');
const { constants: { MAX_STRING_LENGTH } } = require('node:buffer');
const { isMainThread, parentPort, Worker, workerData } = require('node:worker_threads');
const { once } = require('node:events');

const streamThreshold = 192 * 1024 * 1024;
const blockSize = 2 * 1024 * 1024;
const propertyLimit = 4096;
const payloadKey = '__ofmpArchiveProperties';
const archiveKey = 'propertyArchiveId';
const tables = new Set(['features', 'nodes', 'nodeAttributes', 'nativeNodes', 'nodeUse', 'tiles', 'fineTiles', 'references']);
const renderProperties = new Set(['ref', 'oneway', 'parking', 'driving_side']);
const validArchiveId = id => typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id);
const archiveFile = (directory, id) => {
  if (!validArchiveId(id)) throw Error('项目数据无效');
  return path.join(directory, id + '.bin');
};
function cachePath(directory, file, stat) {
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([path.resolve(file), stat.size, stat.mtimeMs, stat.ctimeMs, stat.ino]))
    .digest('hex');
  return path.join(directory, fingerprint + '.index');
}

// Keep byte offsets in the lexer. UTF-8 decoding happens only on complete
// records, so a Chinese name split between disk buffers stays intact.
async function readAtlasJSON(file, onEntry) {
  const metadata = [];
  const tableData = Object.create(null);
  let table = null, depth = 0, string = false, escaped = false, key = null;
  let root = '', extension = '', atlas = '', capture = null;
  const frame = [];
  const punctuation = /[{}\[\]",:]/g;
  const inString = /["\\]/g;
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 8 * 1024 * 1024 })) {
    const bytes = chunk.toString('latin1');
    let index = 0, start = 0;
    const append = (end) => {
      if (end <= start) return;
      const part = chunk.subarray(start, end);
      if (table) table.parts.push(part);
      else metadata.push(part);
    };
    while (index < bytes.length) {
      if (escaped) {
        if (capture) capture.push(chunk.subarray(index, index + 1));
        index++;
        escaped = false;
        continue;
      }
      const pattern = string ? inString : punctuation;
      pattern.lastIndex = index;
      const match = pattern.exec(bytes);
      if (!match) {
        if (capture) capture.push(chunk.subarray(index));
        break;
      }
      const at = match.index;
      const char = match[0];
      if (string) {
        if (capture) capture.push(chunk.subarray(index, at + (char === '\\' ? 1 : 0)));
        if (char === '\\') {
          if (capture && at + 1 < bytes.length) capture.push(chunk.subarray(at + 1, at + 2));
          escaped = at + 1 === bytes.length;
          index = at + 2;
          continue;
        }
        string = false;
        if (capture) {
          key = JSON.parse('"' + Buffer.concat(capture).toString('utf8') + '"');
          capture = null;
        }
      } else if (char === '"') {
        string = true;
        if (!table && frame[depth - 1]?.expectKey) capture = [];
      } else if (char === ':') {
        if (frame[depth - 1]?.expectKey) {
          frame[depth - 1].expectKey = false;
          if (depth === 1) root = key;
          if (depth === 2) extension = key;
          if (depth === 3) atlas = key;
        }
      } else if (char === '{' || char === '[') {
        if (char === '{' && depth === 3 && root === 'extensions' && extension === 'planetAtlas' && tables.has(atlas)) {
          append(at + 1);
          start = at + 1;
          table = { name: atlas, depth: depth + 1, parts: [], entries: 0 };
          tableData[atlas] = Object.create(null);
        }
        frame[depth++] = { expectKey: !table && char === '{' && depth <= 3 };
      } else {
        if (table && depth === table.depth && (char === ',' || char === '}')) {
          append(at);
          const raw = table.parts.length === 1 ? table.parts[0] : Buffer.concat(table.parts);
          const content = raw.toString('utf8').trim();
          if (content) {
            const pair = Object.entries(JSON.parse('{' + content + '}'));
            if (pair.length !== 1) throw Error('星球数据记录无效');
            const [[id, record]] = pair;
            tableData[table.name][id] = onEntry(table.name, record);
            table.entries++;
          } else if (char === ',' || table.entries) throw Error('星球数据记录无效');
          table.parts = [];
          start = at + 1;
          if (char === '}') {
            table = null;
            start = at;
          }
        }
        if (char === '}' || char === ']') depth--;
        else if (!table && depth <= 3 && frame[depth - 1]) frame[depth - 1].expectKey = true;
      }
      index = at + 1;
    }
    append(chunk.length);
  }
  if (string || depth !== 0 || table) throw Error('项目文件不完整');
  const project = JSON.parse(Buffer.concat(metadata).toString('utf8'));
  if (project.coordinateSystem?.type !== 'planet' || !project.extensions?.planetAtlas)
    throw Error('大型项目缺少星球索引');
  Object.assign(project.extensions.planetAtlas, tableData);
  return project;
}

async function unpackLargeProject(file, directory, id) {
  const outputFile = archiveFile(directory, id);
  await files.mkdir(directory, { recursive: true });
  let writer, offset = 0, bytes = 0, spilled = 0;
  let block = [];
  const flush = () => {
    if (!bytes) return;
    const data = deflateRawSync(Buffer.concat(block, bytes), { level: 1 });
    const length = Buffer.allocUnsafe(4);
    length.writeUInt32LE(data.length);
    writer ??= fs.openSync(outputFile, 'wx');
    fs.writeFileSync(writer, length);
    fs.writeFileSync(writer, data);
    offset += length.length + data.length;
    block = [];
    bytes = 0;
  };
  try {
    const project = await readAtlasJSON(file, (table, record) => {
      if (table !== 'features' || !record?.properties) return record;
      const entries = Object.entries(record.properties)
        .filter(([key, value]) => !renderProperties.has(key) && typeof value === 'string' && value.length > propertyLimit);
      if (!entries.length) return record;
      const data = Buffer.from(JSON.stringify(Object.fromEntries(entries)));
      if (bytes && bytes + data.length > blockSize) flush();
      record[payloadKey] = [offset, bytes, data.length];
      for (const [key] of entries) delete record.properties[key];
      block.push(data);
      bytes += data.length;
      spilled++;
      return record;
    });
    flush();
    if (spilled) project.extensions.planetAtlas[archiveKey] = id;
    const nodes = project.nodes ?? project.entities?.osm?.nodes;
    const features = project.features ?? project.entities?.osm?.ways;
    if (project.format !== 'ofmp' || typeof project.id !== 'string' ||
        !/^[\w-]{1,100}$/.test(project.id) || !nodes || !features)
      throw Error('项目数据无效');
    return { data: JSON.stringify(project), metadata: { id: project.id, name: project.name }, spilled, cacheBytes: offset };
  } catch (error) {
    if (writer !== undefined) { fs.closeSync(writer); writer = undefined; }
    await files.unlink(outputFile).catch(() => {});
    throw error;
  } finally {
    if (writer !== undefined) fs.closeSync(writer);
  }
}

class PropertyReader {
  constructor(file) {
    this.file = fs.openSync(file, 'r');
    this.cache = new Map();
  }
  read(descriptor) {
    if (!Array.isArray(descriptor) || descriptor.length !== 3 ||
        !descriptor.every(value => Number.isSafeInteger(value) && value >= 0))
      throw Error('存档属性索引无效');
    const [offset, start, length] = descriptor;
    let block = this.cache.get(offset);
    if (!block) {
      const header = Buffer.allocUnsafe(4);
      if (fs.readSync(this.file, header, 0, 4, offset) !== 4) throw Error('存档属性索引无效');
      const size = header.readUInt32LE();
      const info = fs.fstatSync(this.file);
      if (!size || size > info.size - offset - 4) throw Error('存档属性索引无效');
      const compressed = Buffer.allocUnsafe(size);
      if (fs.readSync(this.file, compressed, 0, size, offset + 4) !== size) throw Error('存档属性索引无效');
      block = inflateRawSync(compressed);
      this.cache.set(offset, block);
      if (this.cache.size > 4) this.cache.delete(this.cache.keys().next().value);
    }
    if (start + length > block.length) throw Error('存档属性索引无效');
    return block.subarray(start, start + length);
  }
  close() { fs.closeSync(this.file); }
}

async function writePortableProject(data, destination, directory) {
  const project = JSON.parse(data);
  const atlas = project.extensions?.planetAtlas;
  const reader = new PropertyReader(archiveFile(directory, atlas?.[archiveKey]));
  const temp = destination + '.' + randomUUID() + '.tmp';
  const output = fs.createWriteStream(temp, { flags: 'wx' });
  try {
    const { features, [archiveKey]: id, ...rest } = atlas;
    const { extensions: { planetAtlas, ...extensions }, ...root } = project;
    const prefix = JSON.stringify({ ...root, extensions: { ...extensions, planetAtlas: rest } });
    let pending = [prefix.slice(0, -3), Object.keys(rest).length ? ',"features":{' : '"features":{'];
    let bytes = prefix.length, first = true;
    for (const featureId in features) {
      const { [payloadKey]: descriptor, ...record } = features[featureId];
      let encoded;
      if (descriptor) {
        // Preserve the user's string values without a second parse/stringify
        // of the gigabytes being copied back into a portable archive.
        const spill = reader.read(descriptor).toString('utf8');
        const properties = JSON.stringify(record.properties || {});
        const combined = properties.length > 2 ? spill.slice(0, -1) + ',' + properties.slice(1) : spill;
        delete record.properties;
        const base = JSON.stringify(record);
        encoded = base.slice(0, -1) + (base.length > 2 ? ',' : '') + '"properties":' + combined + '}';
      } else encoded = JSON.stringify(record);
      const entry = (first ? '' : ',') + JSON.stringify(featureId) + ':' + encoded;
      first = false;
      pending.push(entry);
      bytes += entry.length;
      if (bytes >= blockSize) {
        if (!output.write(pending.join(''))) await once(output, 'drain');
        pending = [];
        bytes = 0;
      }
    }
    output.end(pending.join('') + '}}}}');
    await once(output, 'finish');
    const before = await files.stat(temp);
    await files.rename(temp, destination);
    const after = await files.stat(destination);
    if (before.size === after.size && before.mtimeMs === after.mtimeMs && before.ino === after.ino)
      return { index: cachePath(directory, destination, after), archive: id,
        metadata: { id: project.id, name: project.name } };
  } finally {
    reader.close();
    output.destroy();
    await files.unlink(temp).catch(() => {});
  }
}

function runArchiveWorker(args) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: args });
    worker.once('message', result => result.error ? reject(Error(result.error)) : resolve(result.value));
    worker.once('error', reject);
    worker.once('exit', code => { if (code) reject(Error('大型项目处理失败')); });
  });
}

function createPlanetArchive(directory) {
  const identities = new Map();
  const pending = new Map();
  return {
    async read(file) {
      const stat = await files.stat(file);
      if (stat.size < streamThreshold) return { data: await files.readFile(file, 'utf8') };
      const index = cachePath(directory, file, stat);
      if (pending.has(index)) return pending.get(index);
      const task = (async () => {
        try {
          const header = JSON.parse(await files.readFile(index + '.json', 'utf8'));
          if (header.archive) await files.access(archiveFile(directory, header.archive));
          return { ...header, data: await files.readFile(index, 'utf8'), cached: true };
        } catch (error) {
          if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
        }
        const id = randomUUID();
        let value;
        try {
          value = await runArchiveWorker({ file, directory, id, operation: 'read' });
        } catch (error) {
          if (stat.size <= MAX_STRING_LENGTH && error.message === '大型项目缺少星球索引')
            return { data: await files.readFile(file, 'utf8') };
          throw error;
        }
        const after = await files.stat(file);
        if (cachePath(directory, file, after) !== index) {
          await files.unlink(archiveFile(directory, id)).catch(() => {});
          throw Error('读取期间项目文件已更改');
        }
        const header = { metadata: value.metadata, archive: value.spilled ? id : null,
          spilled: value.spilled, cacheBytes: value.cacheBytes };
        // Publish the header last so a crash cannot expose an incomplete
        // index to the next session. The index is rebuildable from the file.
        await files.writeFile(index, value.data, 'utf8');
        await files.writeFile(index + '.json', JSON.stringify(header));
        return value;
      })();
      pending.set(index, task);
      try { return await task; }
      finally { pending.delete(index); }
    },
    async noteIdentity(file, id) {
      const stat = await files.stat(file);
      identities.set(file, { id, size: stat.size, time: stat.mtimeMs });
    },
    async largeIdentity(file) {
      const stat = await files.stat(file);
      if (stat.size < streamThreshold) return null;
      const known = identities.get(file);
      if (known?.size === stat.size && known.time === stat.mtimeMs) return known.id;
      // Identity is read without loading the archive or trusting a string
      // matched inside one of its feature properties.
      const header = Buffer.alloc(64 * 1024);
      const stream = await files.open(file, 'r');
      try {
        const { bytesRead } = await stream.read(header);
        const match = /^\s*\{\s*"id"\s*:\s*"([\w-]{1,100})"/u.exec(header.subarray(0, bytesRead).toString('utf8'));
        return match?.[1] || '';
      } finally { await stream.close(); }
    },
    async write(data, file) {
      const saved = await runArchiveWorker({ data, file, directory, operation: 'write' });
      if (saved?.index) {
        // This is the compact form of the file that was just written. Reuse
        // it on the next open instead of scanning the portable copy again.
        try {
          await files.writeFile(saved.index, data, 'utf8');
          await files.writeFile(saved.index + '.json', JSON.stringify({ metadata: saved.metadata, archive: saved.archive }));
        } catch {
          // The portable save is already committed. Its index is optional.
        }
      }
    },
    readProperties(id, descriptors) {
      const reader = new PropertyReader(archiveFile(directory, id));
      try { return descriptors.map(entry => JSON.parse(reader.read(entry).toString('utf8'))); }
      finally { reader.close(); }
    },
  };
}

if (!isMainThread && workerData?.operation) {
  const { file, directory, id, operation, data } = workerData;
  const task = operation === 'read' ? unpackLargeProject(file, directory, id) : writePortableProject(data, file, directory);
  task.then(value => parentPort.postMessage({ value }), error => parentPort.postMessage({ error: error.message }));
}

module.exports = { createPlanetArchive, readAtlasJSON, unpackLargeProject, writePortableProject };
