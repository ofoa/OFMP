export const ROAD_RAMP_PRESETS = [
  ['ramp-tight', '紧凑匝道', 45, 25],
  ['ramp-normal', '一般匝道', 90, 40],
  ['ramp-direct', '直连匝道', 180, 55],
].map(([id, name, minimumRadius, maximumTransitionLength]) => ({
  id, name, minimumRadius, maximumTransitionLength, minimumTangent: 0,
  curvatureRate: 1 / (minimumRadius * maximumTransitionLength),
}));

export const ENGINEERING_CONSTRAINT_DEFAULTS = Object.freeze({
  minimumRadius: (30 * 30) / (127 * (0.06 + 0.15)),
  minimumSpiralLength: 15,
  maximumCurvatureRate: 0.5 / (30 / 3.6) ** 3,
});
export function engineeringConstraints(project, scope) {
  const value = project.extensions?.engineeringSettings?.[scope] || {},
    out = {};
  for (const key of Object.keys(ENGINEERING_CONSTRAINT_DEFAULTS)) {
    if (key === "maximumCurvatureRate") continue;
    const n = Number(value[key]);
    out[key] =
      Number.isFinite(n) && n >= (key === "minimumRadius" ? 1 : 0) && n <= 1e6
        ? n
        : ENGINEERING_CONSTRAINT_DEFAULTS[key];
  }
  const rate = Number(value.maximumCurvatureRate);
  out.maximumCurvatureRate =
    Number.isFinite(rate) && rate > 0 && rate <= 1e6
      ? rate
      : Math.min(
          ENGINEERING_CONSTRAINT_DEFAULTS.maximumCurvatureRate,
          1 / (out.minimumRadius * Math.max(1, out.minimumSpiralLength)),
        );
  out.transitionControl = value.transitionControl === 'length' ? 'length' : 'rate';
  const length = Number(value.maximumTransitionLength);
  out.maximumTransitionLength = length > 0 && length <= 1e6
    ? length : Math.min(1e6, 1 / (out.minimumRadius * out.maximumCurvatureRate));
  if (value.quick && typeof value.quick === "object") {
    const { preset, radius, rate, tangent } = value.quick;
    out.quick = { preset: typeof preset === "string" ? preset : "custom", autoPath: value.quick.autoPath !== false };
    if (Number.isFinite(value.quick.radiusStep) && value.quick.radiusStep > 0) out.quick.radiusStep = value.quick.radiusStep;
    else if (Object.hasOwn(value.quick, 'radiusStep') && value.quick.radiusStep == null) out.quick.radiusStep = null;
    if (Number.isFinite(radius) && radius >= 1 && radius <= 1e6) out.quick.radius = radius;
    if (Number.isFinite(rate) && rate >= 1e-10 && rate <= 1e6) out.quick.rate = rate;
    out.quick.transitionControl = value.quick.transitionControl === 'length' ? 'length' : 'rate';
    if (value.quick.maximumTransitionLength > 0 && value.quick.maximumTransitionLength <= 1e6)
      out.quick.maximumTransitionLength = Number(value.quick.maximumTransitionLength);
    if (Number.isFinite(tangent) && tangent >= 0 && tangent <= 1e6) out.quick.tangent = tangent;
  }
  return out;
}
export function setEngineeringConstraints(project, scope, value) {
  if (!["road", "rail"].includes(scope)) throw Error("工程类别无效");
  const settings = (project.extensions.engineeringSettings ??= {});
  settings[scope] = { ...settings[scope], ...value };
  if (Object.hasOwn(value, "maximumCurvatureRate"))
    settings[scope].minimumSpiralLength = 0;
  else if (Object.hasOwn(value, "minimumSpiralLength"))
    delete settings[scope].maximumCurvatureRate;
  settings[scope] = engineeringConstraints(project, scope);
}
