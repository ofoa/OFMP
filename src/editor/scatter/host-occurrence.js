import data from "./occurrence-profiles-data.js";
import { domainBag, domainValueObject, osmTagObject } from "../entities/tag-keys.js";
import context from "./context-profiles-data.js";
import { shopCount } from "./statistical-sampling.js";
export const SHOP_OCCURRENCE_DATA = data;
export const indoorShopCount = (host, category) =>
  (host.slots[category] || []).filter((p) => p[2]).length;
export const planShopCount = (host, category) =>
  data.horizontalCounts?.[host.id]?.[category]?.planCount ??
  indoorShopCount(host, category);
export const sourceHostKind = (host) => data.hostKinds[host.id] || host.group;
export function targetHostKind(feature, group) {
  if (group !== "housing") return group;
  const t = { ...osmTagObject(feature.tags), ...domainValueObject(domainBag(feature)) },
    building = t["building:use"] || t.building || feature.category;
  if (["apartments", "dormitory"].includes(building)) return "apartments";
  if (["house", "detached", "terrace", "semidetached_house"].includes(building))
    return "house";
  return "housing";
}
const pools = new Map();
function population(category, kind) {
  const key = category + ":" + kind;
  if (!pools.has(key)) {
    const rows = context.hosts.filter((h) =>
      kind === "housing"
        ? h.group === "housing"
        : kind === "bank" && category === "atm"
          ? h.group === "bank" || h.hasBank
          : sourceHostKind(h) === kind,
    );
    pools.set(key, {
      rows,
      ids: new Set(rows.map((h) => h.id)),
      positive: rows.filter((h) => indoorShopCount(h, category) > 0),
    });
  }
  return pools.get(key);
}
export function hostOccurrenceCell(feature, group, category) {
  const requestedKind = targetHostKind(feature, group),
    kind = data.business[category]?.[requestedKind]
      ? requestedKind
      : requestedKind === "supermarket"
        ? "retail"
        : "generic",
    cell = data.business[category]?.[kind];
  return { kind, cell };
}
export function hostShopOccurrence(feature, group, category, neighbours) {
  const { kind, cell } = hostOccurrenceCell(feature, group, category);
  if (!cell?.hosts || !cell.occupied)
    return { kind, probability: 0, positive: [], meanWhenPresent: 0 };
  const all = population(category, kind),
    local = neighbours.filter((h) => all.ids.has(h.id)),
    occupied = local.filter((h) => indoorShopCount(h, category) > 0),
    // One sampled area's worth of hosts regularizes a small geometric
    // shortlist toward the measured store-type/building-type occurrence.
    // Zero-count hosts remain evidence; nearby outdoor POIs do not count.
    exposure = cell.hosts / cell.sources,
    probability =
      (occupied.length + cell.probability * exposure) /
      (local.length + exposure),
    positive = occupied.length ? occupied : all.positive,
    priorMean = cell.meanInPlanWhenPresent,
    priorSecond = cell.planVariance + priorMean ** 2,
    meanWhenPresent =
      (positive.reduce((n, h) => n + planShopCount(h, category), 0) +
        exposure * priorMean) /
      (positive.length + exposure),
    second =
      (positive.reduce((n, h) => n + planShopCount(h, category) ** 2, 0) +
        exposure * priorSecond) /
      (positive.length + exposure),
    varianceWhenPresent = Math.max(0, second - meanWhenPresent ** 2);
  return {
    kind,
    probability,
    meanWhenPresent,
    varianceWhenPresent,
    maximum: cell.planMaximum,
    sampleHosts: cell.hosts,
    occupiedHosts: cell.occupied,
    localHosts: local.length,
  };
}

export function sampleHostShops(model, category, density, random) {
  let target = 0;
  for (let i = 0; i < Math.ceil(density); i++) {
    const exposure = Math.min(1, density - i);
    if (
      random() >= model.probability * exposure ||
      !(model.meanWhenPresent >= 1)
    )
      continue;
    target += shopCount(model, random);
  }
  return { target };
}
