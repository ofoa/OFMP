import { settings } from './settings.js';
import { roadMetricsForSave } from '../../planet/road-metrics.js';
export class AutosaveController {
  constructor({ getProject, getRevision, save, serialize = JSON.stringify, onStatus = () => {}, timers = globalThis }) {
    Object.assign(this, { getProject, getRevision, save, serialize, onStatus, timers });
    this.key = null;
    this.last = null;
    this.busy = false;
  }
  configure() {
    const p = this.getProject(),
      s = settings(p),
      key = p.id + ':' + s.autosaveEnabled + ':' + s.autosaveMinutes;
    if (this.key === key) return;
    this.dispose();
    this.key = key;
    if (s.autosaveEnabled) this.timer = this.timers.setInterval(() => this.tick(), s.autosaveMinutes * 60000);
  }
  async tick() {
    const p = this.getProject(),
      revision = this.getRevision(),
      key = p.id + ':' + revision;
    if (this.busy || this.last === key || !settings(p).autosaveEnabled) return;
    this.busy = true;
    try {
      const result = await this.save(this.serialize(roadMetricsForSave(p)));
      this.last = key;
      if (this.getProject().id === p.id) this.onStatus({ ok: true, result, revision, projectId: p.id });
    } catch (error) {
      this.onStatus({ ok: false, error });
    } finally {
      this.busy = false;
    }
  }
  dispose() {
    if (this.timer) this.timers.clearInterval(this.timer);
    this.timer = null;
    this.key = null;
  }
}
