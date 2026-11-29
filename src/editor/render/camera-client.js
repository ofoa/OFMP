import { styleContext } from '../model/style-context.js';

export const yieldCameraWork = () =>
  globalThis.scheduler?.yield?.() ?? new Promise((resolve) => setTimeout(resolve, 0));

export class CameraRenderer {
  constructor(publish, onError) {
    this.publish = publish;
    this.onError = onError;
    this.worker = new Worker(new URL('./camera-worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }) => this.complete(data);
    this.worker.onerror = ({ message }) => this.fail(Error(message));
    this.worker.onmessageerror = () => this.fail(Error('Could not read the camera scene'));
    this.serial = 0;
  }

  request(job) {
    this.waiting = job;
    // A module worker can still be evaluating its imports. Wait until its
    // message handler is installed before sending the project snapshot.
    if (this.ready && !this.active) this.start();
  }

  prime(project, revision, valid) {
    if (this.active || this.waiting || (this.source?.project === project && this.source.revision === revision))
      return;
    this.waiting = { project, revision, valid, sourceValid: valid, prime: true };
    if (this.ready) this.start();
  }

  async start() {
    const job = this.waiting;
    if (!job) return;
    this.waiting = null;
    this.active = job;
    try {
      if (this.source?.project !== job.project || this.source.revision !== job.revision) {
        const source = { project: job.project, revision: job.revision, key: ++this.serial };
        await this.sync(source, job.sourceValid || job.valid);
        if (!(job.sourceValid || job.valid)()) return this.next();
        this.source = source;
      }
      if (!job.valid()) return this.next();
      const waiting = this.waiting;
      const current = waiting?.project === job.project && waiting.revision === job.revision && waiting.valid()
        ? waiting : job;
      if (current.prime) return this.next();
      this.active = current;
      if (waiting === current) this.waiting = null;
      current.id = ++this.serial;
      if (current.packet.trace) current.sent = performance.now();
      this.worker.postMessage({ ...current.packet, type: 'render', key: this.source.key, id: current.id });
    } catch (error) {
      this.fail(error);
    }
  }

  async sync({ project, key }, valid) {
    const { display, layers, styleTheme, stylePolicies, customLayers } = project.extensions || {};
    await yieldCameraWork();
    if (!valid()) return;
    this.worker.postMessage({
      type: 'project', key,
      project: {
        id: project.id, extent: project.extent, styles: project.styles, relations: project.relations,
        references: [],
        extensions: { display, layers, styleTheme, stylePolicies, customLayers },
      },
      styleContext: styleContext(project),
    });
    const keys = Object.keys(project.nodes);
    for (let start = 0; start < keys.length && valid(); start += 2048) {
      const items = keys.slice(start, start + 2048).map(id => [id, project.nodes[id]]);
      this.worker.postMessage({ type: 'nodes', key, items });
      await yieldCameraWork();
    }
    for (let start = 0; start < project.features.length && valid(); start += 256) {
      const items = project.features.slice(start, start + 256);
      this.worker.postMessage({ type: 'features', key, items });
      await yieldCameraWork();
    }
  }

  async complete(data) {
    if (data.ready) {
      this.ready = true;
      this.start();
      return;
    }
    const job = this.active;
    if (data.error) return this.fail(Error(data.error));
    if (!job || data.id !== job.id) return;
    try {
      if (job.valid()) await this.publish(job, data.parts, data.timings);
      this.next();
    } catch (error) {
      this.fail(error);
    }
  }

  next() {
    this.active = null;
    if (this.waiting) this.start();
  }

  close() {
    this.worker.terminate();
    this.active = this.waiting = this.source = null;
  }

  fail(error) {
    this.close();
    this.onError(error);
  }
}
