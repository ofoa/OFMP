const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const queues = new Map();
function atomicWrite(file, data) {
  const previous = queues.get(file) || Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(async () => {
      const tmp = file + '.' + randomUUID() + '.tmp';
      try {
        await fs.writeFile(tmp, data);
        for (let i = 0; ; i++) {
          try {
            await fs.rename(tmp, file);
            break;
          } catch (error) {
            if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
            if (i >= 4) {
              // Never truncate the last valid save as a fallback. A failed
              // copy (including ENOSPC) destroys it before the new data is
              // durable. Leave the destination intact and let the next save
              // retry the atomic replacement after the lock is released.
              throw error;
            }
            await new Promise((r) => setTimeout(r, 80 * (i + 1)));
          }
        }
      } finally {
        await fs.unlink(tmp).catch(() => {});
      }
    });
  queues.set(file, next);
  next
    .finally(() => {
      if (queues.get(file) === next) queues.delete(file);
    })
    .catch(() => {});
  return next;
}
function projectMetadata(data) {
  const p = typeof data === 'string' ? JSON.parse(data) : data;
  // v6 files are layered; v5 files keep nodes/features at the top level.
  const nodes = p.nodes ?? p.entities?.osm?.nodes;
  const features = p.features ?? p.entities?.osm?.ways;
  if (
    p.format !== 'ofmp' ||
    typeof p.id !== 'string' ||
    !/^[\w-]{1,100}$/.test(p.id) ||
    !nodes ||
    !features
  )
    throw Error('项目数据无效');
  const propertyArchiveId = p.extensions?.planetAtlas?.propertyArchiveId;
  return { id: p.id, name: p.name, ...(propertyArchiveId && { propertyArchiveId }) };
}
const projectIdentity = (data) => projectMetadata(data).id;
function nameForProjectFile(project, file) {
  return project.coordinateSystem?.type === 'planet'
    ? path.basename(file).replace(/\.(ofmp|json)$/i, '')
    : project.name;
}
function createStorage(directory, planetArchive = null) {
  const paths = new Map(),
    manifest = path.join(directory, 'project-paths.json'),
    planetEditFile = path.join(directory, 'planet-edit.json');
  const projectJobs = new Map();
  const serialized = (id, operation) => {
    const task = (projectJobs.get(id) || Promise.resolve()).catch(() => {}).then(operation);
    projectJobs.set(id, task);
    task
      .finally(() => {
        if (projectJobs.get(id) === task) projectJobs.delete(id);
      })
      .catch(() => {});
    return task;
  };
  const ready = fs
    .readFile(manifest, 'utf8')
    .then((data) => {
      for (const [id, file] of Object.entries(JSON.parse(data)))
        if (typeof file === 'string' && path.isAbsolute(file) && !paths.has(id)) paths.set(id, file);
    })
    .catch(() => {});
  const identityAt = async file => {
    const id = await planetArchive?.largeIdentity(file);
    return id ?? projectIdentity(await fs.readFile(file, 'utf8'));
  };
  const api = {
    async recoverProject(id, draftOnly = false) {
      if (typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id)) return null;
      await ready;
      const draft = path.join(directory, id + '.ofmp');
      const saved = draftOnly ? null : paths.get(id);
      const timeOf = file => file ? fs.stat(file).then(stat => stat.mtimeMs, () => 0) : 0;
      const [draftTime, savedTime] = await Promise.all([timeOf(draft), timeOf(saved)]);
      const copies = [{ file: draft, time: draftTime }, { file: saved, time: savedTime }].sort((a, b) => b.time - a.time);
      for (const { file, time } of copies) {
        if (!time) continue;
        try {
          const data = file === saved && planetArchive ? (await planetArchive.read(file)).data : await fs.readFile(file, 'utf8');
          if (projectIdentity(data) === id) return { data, time };
        } catch {}
      }
      return null;
    },
    async planetEditState() {
      try { return JSON.parse(await fs.readFile(planetEditFile, 'utf8')); }
      catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) return null; throw error; }
    },
    async forgetPlanetEdit() {
      await fs.unlink(planetEditFile).catch(error => { if (error.code !== 'ENOENT') throw error; });
    },
    async checkpointPlanetEdit({ parent, local, localId, view }) {
      const parentId = projectIdentity(parent);
      if (typeof localId !== 'string' || !/^[\w-]{1,100}$/.test(localId) || localId === parentId ||
          (local != null && projectIdentity(local) !== localId)) throw Error('局部编辑存档无效');
      const checkpoint = (id, data) => serialized(id, () => atomicWrite(path.join(directory, id + '.ofmp'), data));
      await fs.mkdir(directory, { recursive: true });
      await checkpoint(parentId, parent);
      if (local != null) await checkpoint(localId, local);
      await atomicWrite(planetEditFile, JSON.stringify({ parentId, localId, done: local == null, view }));
    },
    async projectPath(id) {
      await ready;
      return paths.get(id) || null;
    },
    remember(data, file) {
      return api.rememberOpened(projectIdentity(data), file);
    },
    async rememberOpened(id, file) {
      paths.set(id, file);
      await ready;
      await fs.mkdir(directory, { recursive: true });
      await atomicWrite(manifest, JSON.stringify(Object.fromEntries(paths)));
    },
    saveProject(data, file) {
      const project = JSON.parse(data), metadata = projectMetadata(project);
      metadata.name = nameForProjectFile(project, file);
      if (project.name !== metadata.name) {
        project.name = metadata.name;
        data = JSON.stringify(project, null, 2);
      }
      return serialized(metadata.id, async () => {
        if (metadata.propertyArchiveId && planetArchive) {
          await planetArchive.write(data, file);
          await planetArchive.noteIdentity(file, metadata.id);
        } else await atomicWrite(file, data);
        await api.rememberOpened(metadata.id, file);
        return metadata.name;
      });
    },
    async saveExisting(data) {
      const id = projectIdentity(data);
      await ready;
      const file = paths.get(id);
      if (!file) return null;
      let existing;
      try {
        existing = await identityAt(file);
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
      if (existing !== id)
        throw Error('目标文件已被其他项目替换，请使用另存为');
      await api.saveProject(data, file);
      return file;
    },
    autosave(data) {
      const project = JSON.parse(data);
      const { id, propertyArchiveId } = projectMetadata(project);
      return serialized(id, async () => {
        await ready;
        const target = paths.get(id);
        const actualName = target && nameForProjectFile(project, target);
        if (actualName && actualName !== project.name) {
          project.name = actualName;
          data = JSON.stringify(project);
        }
        await fs.mkdir(directory, { recursive: true });
        const recovery = path.join(directory, id + '.ofmp');
        await atomicWrite(recovery, data);
        // Explicit Save reconstructs the portable multi-gigabyte file. A
        // camera movement only needs to update the compact recovery state.
        if (propertyArchiveId && planetArchive)
          return { path: recovery, recoveryPath: recovery, savedToProject: false };
        let file = target;
        if (file) {
          try {
            if (await identityAt(file) !== id) file = null;
          } catch (error) {
            if (error.code !== 'ENOENT') throw error;
          }
        }
        if (file) await atomicWrite(file, data);
        return { path: file || recovery, recoveryPath: recovery, savedToProject: !!file };
      });
    },
    async recover() {
      let entries;
      try {
        entries = await fs.readdir(directory);
      } catch {
        return null;
      }
      const files = await Promise.all(
        entries
          .filter((n) => /^[\w-]+\.ofmp$/.test(n))
          .map(async (name) => ({
            file: path.join(directory, name),
            time: (await fs.stat(path.join(directory, name))).mtimeMs,
          })),
      );
      files.sort((a, b) => b.time - a.time);
      for (const f of files) {
        try {
          const data = await fs.readFile(f.file, 'utf8');
          projectIdentity(data);
          return { data, path: f.file, time: f.time };
        } catch {}
      }
      return null;
    },
  };
  return api;
}
module.exports = { atomicWrite, projectIdentity, projectMetadata, createStorage, nameForProjectFile };
