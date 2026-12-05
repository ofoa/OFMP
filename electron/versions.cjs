const fs = require('node:fs/promises'),
  path = require('node:path'),
  crypto = require('node:crypto'),
  zlib = require('node:zlib'),
  { promisify } = require('node:util');
const { atomicWrite, projectIdentity } = require('./storage.cjs');
const {collectHistory,prepareHistoryCollection}=require('./history-maintenance.cjs');
const {referencedAssetIds:referencedAssets}=require('./history-assets.cjs');
const gzip = promisify(zlib.gzip),
  gunzip = promisify(zlib.gunzip),
  hash = (text) => crypto.createHash('sha256').update(text).digest('hex');
const safeId = (id) => {
  if (typeof id !== 'string' || !/^[-\w]{1,100}$/.test(id)) throw Error('项目标识无效');
  return id;
};
const safeHash = (value) => {
  if (!/^[a-f0-9]{64}$/.test(value)) throw Error('版本数据无效');
  return value;
};
function createVersions(directory) {
  let pending = Promise.resolve();
  const known = new Set(),
    assetIndexes = new Map(),sessionAssets=new Map(),maintenanceAt=new Map(),maintenanceTimers=new Map();
  let assetGeneration=0;
  function protectAsset(id,key){
    if(!sessionAssets.has(id))sessionAssets.set(id,new Set());
    const ids=sessionAssets.get(id);if(!ids.has(key)){ids.add(key);assetGeneration++;}
  }
  const serial = (fn) => {
    const result = pending.catch(() => {}).then(fn);
    pending = result;
    return result;
  };
  const folder = (id) => path.join(directory, safeId(id));
  async function writeCompressed(file, text) {
    if (known.has(file)) return;
    try {
      // A file left by an older interrupted/non-atomic writer may exist but
      // contain a truncated gzip. Validate once per session before trusting
      // it; the in-memory text is the authoritative repair source.
      const existing = (await gunzip(await fs.readFile(file))).toString();
      if (existing !== text) throw Error('历史记录内容不完整');
      known.add(file);
      return;
    } catch (error) {
      if (error.code && !['ENOENT','Z_BUF_ERROR','Z_DATA_ERROR'].includes(error.code)) throw error;
    }
    await fs.mkdir(path.dirname(file), { recursive: true });
    await atomicWrite(file, await gzip(text));
    known.add(file);
  }
  async function writeState(id, data) {
    if (typeof data !== 'string' || projectIdentity(data) !== id) throw Error('历史记录不能混入其他项目');
    data = JSON.stringify(JSON.parse(data));
    const digest = hash(data),
      file = path.join(folder(id), 'states', digest + '.gz');
    if (known.has(file)) return digest;
    const document = JSON.parse(data),
      blobs = [],
      todo = [{ value: document, path: [] }];
    while (todo.length) {
      const item = todo.pop();
      for (const key of Object.keys(item.value)) {
        const value = item.value[key],
          at = [...item.path, key];
        if (typeof value === 'string' && value.length > 2048) {
          const blobHash = hash(value);
          await writeCompressed(path.join(folder(id), 'blobs', blobHash + '.gz'), value);
          blobs.push({ path: at, hash: blobHash });
          item.value[key] = null;
        } else if (value && typeof value === 'object') todo.push({ value, path: at });
      }
    }
    await writeCompressed(file, JSON.stringify({ document, blobs }));
    return digest;
  }
  async function readState(id, digest) {
    const packed = JSON.parse(
      (await gunzip(await fs.readFile(path.join(folder(id), 'states', safeHash(digest) + '.gz')))).toString(),
    );
    const cache = new Map();
    for (const blob of packed.blobs) {
      let text = cache.get(blob.hash);
      if (text === undefined) {
        text = (
          await gunzip(await fs.readFile(path.join(folder(id), 'blobs', safeHash(blob.hash) + '.gz')))
        ).toString();
        cache.set(blob.hash, text);
      }
      let target = packed.document;
      for (const key of blob.path.slice(0, -1)) {
        if (!Object.hasOwn(target, key)) throw Error('版本引用无效');
        target = target[key];
      }
      Object.defineProperty(target, blob.path.at(-1), {
        value: text,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    const data = JSON.stringify(packed.document);
    if (hash(data) !== digest || projectIdentity(data) !== id) throw Error('版本文件校验失败');
    return data;
  }
  async function readIndex(id) {
    try {
      return JSON.parse(await fs.readFile(path.join(folder(id), 'snapshots.json'), 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
  }
  async function assetIndex(id) {
    if (assetIndexes.has(id)) return assetIndexes.get(id);
    let index = {};
    try {
      index = JSON.parse(await fs.readFile(path.join(folder(id), 'assets.json'), 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    assetIndexes.set(id, index);
    return index;
  }
  async function loadAssets(id, requested = null) {
    const index = await assetIndex(id),
      result = {};
    const entries = requested
      ? [...requested].map((asset) => {
          const digest = index[asset];
          if (!digest) console.warn('[B3] 资产索引缺少条目', { project: id, asset });
          return [asset, digest];
        }).filter(([, digest]) => digest)
      : Object.entries(index);
    // Imported SVG maps may reference thousands of small source assets. Read
    // them in bounded batches instead of paying one filesystem round trip per
    // asset (or starting thousands of decompressions at once).
    for (let start = 0; start < entries.length; start += 8)
      await Promise.all(entries.slice(start, start + 8).map(async ([asset, digest]) => {
        result[asset] = (
          await gunzip(await fs.readFile(path.join(folder(id), 'blobs', safeHash(digest) + '.gz')))
        ).toString();
        protectAsset(id,asset);
      }));
    return result;
  }
  async function maintain(id,options={}){
    const generation=options.assetGeneration??assetGeneration;
    const result=await collectHistory(directory,id,{...options,protectedAssets:[...(sessionAssets.get(id)||[]),...(options.protectedAssets||[])],
      beforeCommit:async plan=>{if(generation!==assetGeneration)throw Error('历史素材正在读取，延后回收');await options.beforeCommit?.(plan);}});
    assetIndexes.set(id,result.assets);for(const file of result.deleted)known.delete(file);return result;
  }
  function scheduleMaintenance(id){
    clearTimeout(maintenanceTimers.get(id));maintenanceTimers.delete(id);
    const now=Date.now();if(now-(maintenanceAt.get(id)||0)<10*60*1000)return;
    const timer=setTimeout(()=>{maintenanceTimers.delete(id);maintenanceAt.set(id,Date.now());
      const generation=assetGeneration;
      // Read/decompress off the main thread and outside the history writer's
      // queue. Only the short validated commit is serialized with saves.
      prepareHistoryCollection(directory,id,{background:true,protectedAssets:[...(sessionAssets.get(id)||[])]})
      .then(preparedPlan=>serial(()=>maintain(id,{maxFiles:2048,preparedPlan,assetGeneration:generation}))).catch(error=>{
      // An audit failure must not turn a successful save into an error or
      // permit best-effort deletion with an incomplete reference graph.
      console.warn('历史缓存回收已跳过：'+error.message);
    });},30000);maintenanceTimers.set(id,timer);timer.unref?.();
  }
  return {
    flush: () => pending.catch(() => {}),
    maintainHistory:(id,options={})=>serial(()=>maintain(safeId(id),options)),
    saveHistory(payload) {
      return serial(async () => {
        const { id, current, past, future, notes = [], assets = {}, lazy = false } = payload;
        safeId(id);
        if (!Array.isArray(past) || !Array.isArray(future)) throw Error('历史记录无效');
        const index = { ...await assetIndex(id) };
        for (const [asset, value] of Object.entries(assets)) {
          safeId(asset);
          if (typeof value !== 'string') throw Error('历史素材无效');
          const digest = hash(value);
          await writeCompressed(path.join(folder(id), 'blobs', digest + '.gz'), value);
          index[asset] = digest;
          protectAsset(id,asset);
        }
        await fs.mkdir(folder(id), { recursive: true });
        await atomicWrite(path.join(folder(id), 'assets.json'), JSON.stringify(index));
        assetIndexes.set(id,index);
        const persistState = async (data) => {
          if (data && typeof data === 'object' && typeof data.__ofmp_history === 'string') {
            const digest = safeHash(data.__ofmp_history);
            const file = path.join(folder(id), 'states', digest + '.gz');
            if (!known.has(file)) {
              await fs.access(file);
              known.add(file);
            }
            return digest;
          }
          return writeState(id, data);
        };
        const old = [],
          next = [];
        for (const data of past) old.push(await persistState(data));
        for (const data of future) next.push(await persistState(data));
        const manifest = { version: 1, current: await persistState(current), past: old, future: next, notes };
        await atomicWrite(path.join(folder(id), 'history.json'), JSON.stringify(manifest));
        scheduleMaintenance(id);
        const ref = (digest) => ({ __ofmp_history: digest });
        return lazy ? { past: old.map(ref), future: next.map(ref), current: ref(manifest.current) } : true;
      });
    },
    loadHistory(id, lazy = false) {
      return serial(async () => {
        safeId(id);
        let state;
        try {
          state = JSON.parse(await fs.readFile(path.join(folder(id), 'history.json'), 'utf8'));
        } catch (error) {
          if (error.code === 'ENOENT') return null;
          throw error;
        }
        if (state.version !== 1) throw Error('历史记录版本不受支持');
        const past = [],
          future = [],
          ref = (digest) => ({ __ofmp_history: safeHash(digest) });
        for (const digest of state.past) past.push(lazy ? ref(digest) : await readState(id, digest));
        for (const digest of state.future) future.push(lazy ? ref(digest) : await readState(id, digest));
        const current = await readState(id, state.current);
        const wanted = lazy ? referencedAssets(current) : null;
        const assets = await loadAssets(id, wanted);
        // A snapshot that references an asset owned by another project can
        // never be expanded here. Starting from an empty history is safer than
        // failing every read; the .ofmp document itself is untouched.
        const missing = [...referencedAssets(current)].filter(
          (asset) => !Object.hasOwn(assets, asset),
        );
        if (missing.length) {
          console.warn('[B3] 历史当前状态缺少资产，已从空历史开始', {
            project: id,
            missing: missing.slice(0, 20),
            count: missing.length,
          });
          return null;
        }
        if (lazy) console.info('[B3] loadHistory', {
          project: id,
          referencedAssets: wanted.size,
          loadedAssets: Object.keys(assets).length,
        });
        return {
          current,
          past,
          future,
          notes: state.notes || [],
          // Lazy history references are cheap only if their large SVG assets
          // are lazy as well. Loading the complete accumulated asset index
          // made a 26 MB project decompress several gigabytes on every open.
          assets,
        };
      });
    },
    async readHistoryState(id, state, knownAssets = []) {
      // State files and their blobs are immutable once published. A read can
      // safely run beside a background history save; serialising it behind a
      // large asset write made Ctrl+Z appear unresponsive for seconds.
      id = safeId(id);
      const data = await readState(id, safeHash(state?.__ofmp_history));
      const referenced = referencedAssets(data);
      const missing = new Set(referenced);
      for (const asset of knownAssets) missing.delete(asset);
      const assets = await loadAssets(id, missing);
      console.info('[B3] readHistoryState', {
        project: id,
        referencedAssets: referenced.size,
        missingAssets: missing.size,
        loadedAssets: Object.keys(assets).length,
      });
      return { data, assets };
    },
    recoverLatest: () =>
      serial(async () => {
        let entries;
        try {
          entries = await fs.readdir(directory, { withFileTypes: true });
        } catch {
          return null;
        }
        const candidates = [];
        for (const entry of entries.filter((e) => e.isDirectory() && /^[-\w]{1,100}$/.test(e.name))) {
          try {
            const file = path.join(folder(entry.name), 'history.json');
            candidates.push({ id: entry.name, file, time: (await fs.stat(file)).mtimeMs });
          } catch {}
        }
        candidates.sort((a, b) => b.time - a.time);
        for (const item of candidates) {
          try {
            const state = JSON.parse(await fs.readFile(item.file, 'utf8')),
              compact = await readState(item.id, state.current),
              assets = await loadAssets(item.id, referencedAssets(compact));
            const { HistoryCodec } = await import('../src/editor/state/history-codec.js');
            const codec = new HistoryCodec();
            codec.import(assets);
            const p = codec.restore(compact);
            return { data: JSON.stringify(p), time: item.time, path: item.file };
          } catch {}
        }
        return null;
      }),
    createSnapshot(id, name, data) {
      return serial(async () => {
        safeId(id);
        if (typeof name !== 'string' || !name.trim() || name.length > 120) throw Error('请输入不超过 120 字的快照名称');
        const snapshots = await readIndex(id),
          record = {
            id: crypto.randomUUID(),
            name: name.trim(),
            createdAt: new Date().toISOString(),
            hash: await writeState(id, data),
          };
        snapshots.push(record);
        await atomicWrite(path.join(folder(id), 'snapshots.json'), JSON.stringify(snapshots));
        return record;
      });
    },
    listSnapshots: (id) =>
      serial(async () => {
        safeId(id);
        return (await readIndex(id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      }),
    readSnapshot: (id, snapshotId) =>
      serial(async () => {
        const record = (await readIndex(id)).find((s) => s.id === snapshotId);
        if (!record) throw Error('快照不存在');
        return { record, data: await readState(id, record.hash) };
      }),
    deleteSnapshot: (id, snapshotId) =>
      serial(async () => {
        const records = await readIndex(id);
        await atomicWrite(
          path.join(folder(id), 'snapshots.json'),
          JSON.stringify(records.filter((s) => s.id !== snapshotId)),
        );
        return true;
      }),
  };
}
module.exports = { createVersions };
