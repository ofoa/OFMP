import { settings } from '../state/settings.js';
import { read } from '../entities/tag-keys.js';
const DRIVING_SIDE = { kind: 'tag', key: 'driving_side' };
export function drivingSide(project, feature) {
  const side = feature ? read(feature, DRIVING_SIDE) : undefined;
  return side === 'left' || side === 'right' ? side : settings(project).drivingSide;
}
export function rememberDrivingSide(project, side) {
  project.extensions.drawingDefaults ??= {};
  project.extensions.drawingDefaults.driving_side = side;
}
export function nextDrivingSide(project) {
  return project.extensions?.drawingDefaults?.driving_side ?? '';
}
