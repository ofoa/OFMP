import { drivingSide as effectiveDrivingSide } from '../model/driving-side.js';
import { category, addFeature } from '../model/model.js';
import { isRoad } from '../model/catalog.js';
import { defaultFrontageType } from '../../smart-roads/model/frontage-defaults.js';
import { offsetPath } from '../../smart-roads/geometry/offset-path.js';
import { read } from '../entities/tag-keys.js';

const ONEWAY = { kind: 'tag', key: 'oneway', defaultValue: 'no' };
export function offsetPolyline(points, offset) {
  return offsetPath(points, offset);
}

export function createSideRoads(
  p,
  main,
  {
    width = 7,
    level = 0,
    type = defaultFrontageType(main?.category || ''),
    gap = 0,
    side = 'both',
    drivingSide = effectiveDrivingSide(p, main),
  } = {},
) {
  if (!main || !isRoad(main.category) || !isRoad(type)) throw Error('请选择道路作为主路和辅路类型');
  if (
    ![width, level, gap].every(Number.isFinite) ||
    width <= 0 ||
    width > 1000 ||
    !Number.isInteger(level) ||
    Math.abs(level) > 20 ||
    !['both', 'left', 'right'].includes(side)
  )
    throw Error('辅路参数无效');
  const mainWidth = main.style?.widthM ?? p.styles[main.category]?.widthM ?? category(main.category).widthM;
  const offset = (mainWidth + width) / 2 + gap;
  if (offset <= 0) throw Error('重叠距离不能超过两条道路半宽之和');
  const signs = side === 'both' ? [1, -1] : [side === 'right' ? 1 : -1],
    paths = signs.map((sign) =>
      offsetPolyline(
        main.nodes.map((id) => p.nodes[id]),
        offset * sign,
      ),
    );
  return paths.map((points, i) => {
    const mainOneway = read(main, ONEWAY);
    const oneway = ['yes', '-1'].includes(mainOneway)
      ? mainOneway
      : signs[i] * (drivingSide === 'right' ? 1 : -1) > 0
        ? 'yes'
        : '-1';
    return addFeature(p, type, points, {
      level,
      style: { widthM: width, startCap: 'butt', endCap: 'butt' },
      properties: { oneway, driving_side: drivingSide },
      extensions: { sideRoad: { parent: main.id, side: signs[i] > 0 ? 'right' : 'left', gap } },
      name: '',
    });
  });
}
