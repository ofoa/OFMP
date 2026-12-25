const four = [0, 1, 2, 3];

// The case-by-case sources and observed movements are recorded in
// docs/interchange-references.md. Dimensions come from the controls and hosts.
export const INTERCHANGE_PRESETS = [
  { id: 'cloverleaf', name: '全苜蓿叶', loops: four, size: 90 },
  { id: 'clover-compact', name: '苜蓿叶 · 贴环式', loops: four, urban: 'compact', size: 70 },
  { id: 'clover-tangent', name: '苜蓿叶 · 展开式', loops: four, urban: 'tangent', size: 80 },
  { id: 'clover-frontage', name: '苜蓿叶 · 狭长回转式', loops: four, urban: 'frontage', size: 54 },
  { id: 'single', name: '单苜蓿叶 · 环形入口', surface: 'single-entry', size: 82 },
  { id: 'single-exit', name: '单苜蓿叶 · 环形出口', surface: 'single-exit', size: 90 },
  { id: 'single-tangent', name: '单苜蓿叶 · 带切线', surface: 'single-exit', loop: 'folded-tangent', size: 94 },
  { id: 'single-reverse', name: '单苜蓿叶 · 反向曲线', surface: 'single-entry', loop: 'folded-reverse', size: 98 },
  { id: 'parclo-a2', name: '部分苜蓿叶 A2', surface: 'a2', size: 96 },
  { id: 'parclo-adjacent', name: '部分苜蓿叶 · 同侧双环', surface: 'adjacent', size: 90 },
  { id: 'parclo-opposite', name: '部分苜蓿叶 · 对角双环', surface: 'opposite', size: 90 },
  { id: 'parclo-b2', name: '部分苜蓿叶 B2', surface: 'b2', size: 105 },
  { id: 'parclo-b4', name: '部分苜蓿叶 B4', surface: 'b4', size: 105 },
  { id: 'parclo-three', name: '三环部分苜蓿叶', loops: [0, 1, 2], alternative: 'three-flyover', outerFromCore: true, size: 105 },
  { id: 'system-two-opposite', name: '双环枢纽 · 对角', loops: [0, 2], alternative: 'opposed-flyover', outerFromCore: true, size: 117 },
  { id: 'system-two-adjacent', name: '双环枢纽 · 相邻', loops: [0, 1], alternative: 'adjacent-flyover', outerFromCore: true, size: 104 },
  { id: 'trumpet', name: '喇叭立交 · 连续曲线', arms: 3, alternative: 'swept', size: 90 },
  { id: 'trumpet-tangent', name: '喇叭立交 · 带直道', arms: 3, alternative: 'tangent', size: 90 },
  { id: 'directional-t', name: '定向 T 形立交', arms: 3, alternative: 'flyover', size: 125 },
  { id: 'directional-fork', name: '高速分叉', arms: 3, alternative: 'fork', size: 140 },
  { id: 'diamond', name: '菱形立交', diamond: 'standard-diamond', size: 85 },
  { id: 'diamond-splayed', name: '展宽菱形立交', diamond: 'tangent', size: 90 },
  { id: 'diamond-folded', name: '折叠菱形立交', surface: 'folded', size: 85 },
  { id: 'stack', name: '定向立交', loops: [], alternative: 'stack', shared: true, size: 145 },
  { id: 'turbine', name: '涡轮立交', loops: [], alternative: 'turbine', shared: true, size: 140 },
  { id: 'clover-stack', name: '单环定向立交', loops: [0], alternative: 'flyover', outerFromCore: true, size: 155 },
];

const mod = n => (n + 4) % 4;

// Arms are ordered clockwise. Each entry is a directed traffic movement.
export function interchangeMovements(preset, traffic, orientation = 0, stem = 1) {
  const result = [];
  const add = (from, to, profile, extra) => result.push({
    id: `${from}-${to}`, from, to, direction: from, profile, ...extra,
  });
  if (['adjacent', 'folded'].includes(preset.surface)) {
    // AB layouts keep both loops on one side of the crossroad. The A loop
    // enters the freeway before the crossing, and the B loop exits after it.
    const near = mod(orientation), far = mod(near + 2);
    const a = mod(near - traffic), b = mod(near + traffic);
    const terminal = (from, to, major, folded = false) => add(from, to, folded ? 'folded' : 'direct',
      { diamond: true, major, folded, returnLoop: folded });
    terminal(near, a, near);
    terminal(a, near, near, true);
    terminal(near, b, near, true);
    terminal(b, near, near);
    if (preset.surface === 'adjacent') {
      terminal(far, b, far);
      terminal(a, far, far);
    }
  } else if (preset.surface) {
    // Ramps terminating at a local road are individual directed paths. A
    // local-road turn uses that road between terminals, not a second flyover.
    for (const side of [0, 2]) {
      const major = mod(side + orientation), minor = mod(major - traffic);
      const terminal = (from, to, folded) => add(from, to, folded ? preset.loop || 'folded' : 'direct',
        { diamond: true, major, folded, returnLoop: folded });
      if (preset.surface.startsWith('single-')) {
        if (preset.surface === 'single-exit') {
          // The loop leaves the outbound carriageway after the crossing.
          // It replaces the ordinary exit for that traffic direction.
          if (side === 0) {
            terminal(major, minor, false);
            terminal(major, mod(major + traffic), true);
          }
        } else terminal(major, minor, false);
        terminal(mod(major + traffic), major, false);
        if (side === 0 && preset.surface === 'single-entry') terminal(minor, major, true);
        continue;
      }
      if (preset.surface.startsWith('b')) {
        terminal(mod(major + traffic), major, false);
        terminal(major, mod(major + traffic), true);
        if (preset.surface === 'b4') terminal(major, minor, false);
        continue;
      }
      terminal(major, minor, false);
      if (preset.surface === 'opposite') terminal(mod(major + traffic), major, false);
      terminal(minor, major, true);
    }
  } else if (preset.diamond) {
    for (const from of [0, 2]) {
      const major = mod(from + orientation);
      const minor = mod(major - traffic);
      add(major, minor, preset.diamond, { diamond: true, major });
      add(mod(major + traffic), major, preset.diamond, { diamond: true, major });
    }
  } else if (preset.arms === 3) {
    stem = mod(stem + Math.floor(orientation / 2));
    const stemArms = [mod(stem - 1), mod(stem + 1)];
    const left = mod(stem + traffic * (orientation % 2 ? -1 : 1));
    if (preset.alternative === 'fork') {
      const rightTurn = mod(stem - traffic) === left;
      add(stem, left, rightTurn ? 'fork-right' : 'fork-left', { stem, atStart: true });
      add(left, stem, rightTurn ? 'fork-left' : 'fork-right', { stem, atStart: false });
      return result;
    }
    const connect = (from, to) => {
      const rightTurn = mod(from - traffic) === to;
      if (rightTurn) add(from, to, 'tee-right', { stem, atStart: from === stem });
      else if (preset.alternative === 'flyover') add(from, to, 'tee-flyover', { stem, atStart: from === stem });
      else add(from, to, 'trumpet-flyover', { stem, atStart: from === stem, lead: preset.alternative });
    };
    for (const through of stemArms) {
      const loop = through === left && preset.id !== 'directional-t';
      const stemFirst = mod(stem + traffic) === through;
      const from = stemFirst ? stem : through;
      const to = stemFirst ? through : stem;
      if (loop) add(from, to, 'trumpet-loop', { lead: preset.alternative, atStart: from === stem, stem });
      else connect(from, to);
      connect(to, from);
    }
  } else {
    for (const from of four) {
      // A loop from the adjacent arm occupies the same quadrant. Its
      // companion right-turn ramp must go around it, not cut through it.
      const quadrant = mod((from - orientation) * traffic);
      const outer = preset.loops.includes(mod((from + traffic - orientation) * traffic));
      add(from, mod(from - traffic), preset.urban ? 'urban-outer' :
        preset.shared || preset.outerFromCore ? 'system-outer' : outer ? 'outer' : 'direct',
        preset.alternative === 'adjacent-flyover' && quadrant === 3 ? { commonExit: true } : undefined);
      const loop = preset.loops.includes(quadrant);
      add(from, mod(from + traffic), loop ? 'loop' : preset.alternative || 'semi-direct',
        preset.alternative === 'adjacent-flyover' && !loop ? { outsideLoopLead: quadrant === 3 } : undefined);
    }
  }
  return result;
}

export const canRotateInterchange = preset => preset.arms === 3 && preset.id !== 'directional-t' ||
  preset.urban === 'frontage' || !!preset.diamond || !!preset.surface ||
  (preset.loops.length > 0 && preset.loops.length < 4);
