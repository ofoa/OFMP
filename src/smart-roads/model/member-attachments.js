import { isRoad } from '../../editor/model/catalog.js';
import { nearestOnPoints, distance } from '../../editor/geometry/line-math.js';
import { persistentSmartPart, smartMemberParts } from './smart-member.js';

const EPSILON = 1e-6;
const endpointPair = road => [road.nodes[0], road.nodes.at(-1)];
const ordinaryEndpointRoad = road => road?.geometry === 'line' && isRoad(road.category) &&
  !road.extensions?.smartRoad?.enabled && !road.extensions?.svgSource &&
  !smartMemberParts(road).length && road.nodes[0] !== road.nodes.at(-1);
const roadPlane = (road, id) => {
  const index = road.nodes.indexOf(id);
  const span = road.spans?.find(({ from, to }) => {
    const a = road.nodes.indexOf(from), b = road.nodes.indexOf(to);
    return a >= 0 && b >= 0 && index >= Math.min(a, b) && index <= Math.max(a, b);
  });
  const structure = span?.kind || road.structure || 'ground';
  return [span?.level ?? road.level ?? 0, structure === 'elevated' ? 'bridge' : structure].join(':');
};

function addPeer(point, road, node) {
  const peers = point.crossingPeers ??= [];
  if (!peers.some(peer => peer.node === node && peer.road === road.id && peer.endpoint))
    peers.push({ node, road: road.id, endpoint: true });
}

function markMemberAttachment(point, member, id) {
  const inherited = smartMemberParts(member).some(part => part.baseline?.some(entry => entry.nodeId === id));
  if (!inherited) point.generatedBy ??= 'road-attachment';
}

export function bindSmartMemberEndpoint(project, branch, endpoint, attachment) {
  if (!attachment || !ordinaryEndpointRoad(branch) ||
      !endpointPair(branch).includes(endpoint)) return;
  const member = project.features.find(road => road.id === attachment.road);
  const node = project.nodes[attachment.node], peer = project.nodes[endpoint];
  if (!member || !member.nodes.includes(attachment.node) || !node || !peer ||
      attachment.node === endpoint || distance(node, peer) > EPSILON ||
      roadPlane(member, attachment.node) !== roadPlane(branch, endpoint)) return;
  addPeer(node, branch, endpoint);
  markMemberAttachment(node, member, attachment.node);
}

// Historic T-junctions have distinct coincident node IDs, but no marker on
// the member. Only recover endpoints on the old generated geometry. A move,
// kink, grade-separated junction, or an explicit baseline vertex is left alone.
export function restoreLegacyMemberEndpoints(project, members, roads) {
  const candidates = new Map();
  const key = point => point.x + ':' + point.y;
  for (const member of members) {
    const baseline = persistentSmartPart(member).baseline;
    if (!baseline?.length) continue;
    const known = new Set(baseline.map(point => point.nodeId));
    for (const id of member.nodes.slice(1, -1)) {
      const point = project.nodes[id];
      if (!point || known.has(id) || point.generatedBy || point.crossingPeers?.length) continue;
      const at = key(point);
      if (!candidates.has(at)) candidates.set(at, []);
      candidates.get(at).push({ member, id, point, baseline });
    }
  }
  if (!candidates.size) return;
  for (const branch of roads) {
    if (!ordinaryEndpointRoad(branch)) continue;
    for (const id of endpointPair(branch)) {
      const point = project.nodes[id];
      if (!point) continue;
      const matches = candidates.get(key(point));
      if (!matches) continue;
      const plane = roadPlane(branch, id);
      const eligible = matches.filter(({ member, id: node, baseline }) => node !== id &&
        roadPlane(member, node) === plane && nearestOnPoints(baseline, point)?.d <= EPSILON);
      if (eligible.length === 1) {
        addPeer(eligible[0].point, branch, id);
        eligible[0].point.generatedBy = 'road-attachment';
      }
    }
  }
}

export function liveMemberEndpointPeers(project, member, id, lookup) {
  const point = project.nodes[id];
  if (!point?.crossingPeers?.some(peer => peer.endpoint)) return [];
  const plane = roadPlane(member, id);
  return point.crossingPeers.filter(peer => {
    if (!peer.endpoint) return false;
    const branch = lookup(peer.road), endpoint = project.nodes[peer.node];
    return ordinaryEndpointRoad(branch) && endpointPair(branch).includes(peer.node) &&
      endpoint && distance(point, endpoint) <= EPSILON && roadPlane(branch, peer.node) === plane;
  });
}
