import { isRoad } from '../../editor/model/catalog.js';
import { nearestOnPoints, distance } from '../../editor/geometry/line-math.js';
import { persistentSmartPart, smartMemberParts } from './smart-member.js';

const EPSILON = 1e-6;
const endpointPair = road => [road.nodes[0], road.nodes.at(-1)];
const endpointRoad = road => road?.geometry === 'line' && isRoad(road.category) &&
  !road.extensions?.smartRoad?.enabled && !road.extensions?.svgSource &&
  road.nodes[0] !== road.nodes.at(-1);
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
  if (!attachment || !endpointRoad(branch) ||
      !endpointPair(branch).includes(endpoint)) return;
  const member = project.features.find(road => road.id === attachment.road);
  const node = project.nodes[attachment.node], peer = project.nodes[endpoint];
  if (!member || !member.nodes.includes(attachment.node) || !node || !peer ||
      attachment.node === endpoint || distance(node, peer) > EPSILON ||
      roadPlane(member, attachment.node) !== roadPlane(branch, endpoint)) return;
  addPeer(node, branch, endpoint);
  markMemberAttachment(node, member, attachment.node);
}

// Historic joins may have coincident node IDs without an attachment after
// loading. Only recover unambiguous, same-plane contacts on inherited
// geometry. A saved junction or engineering route may end at a baseline vertex.
export function restoreLegacyMemberEndpoints(project, members, roads) {
  const candidates = new Map();
  const key = point => point.x + ':' + point.y;
  for (const member of members) {
    const baseline = persistentSmartPart(member).baseline;
    if (!baseline?.length) continue;
    const known = new Set(baseline.map(point => point.nodeId));
    for (const id of new Set(member.nodes)) {
      const point = project.nodes[id];
      if (!point || point.generatedBy || point.crossingPeers?.some(peer => peer.endpoint)) continue;
      const at = key(point);
      if (!candidates.has(at)) candidates.set(at, []);
      candidates.get(at).push({ member, id, point, baseline, inherited: known.has(id) });
    }
  }
  if (!candidates.size) return;
  for (const branch of roads) {
    if (!endpointRoad(branch) || smartMemberParts(branch).length) continue;
    for (const id of endpointPair(branch)) {
      const point = project.nodes[id];
      if (!point) continue;
      const matches = candidates.get(key(point));
      if (!matches) continue;
      const plane = roadPlane(branch, id);
      const generatedPath = branch.extensions?.generatedConnection || branch.extensions?.engineeringGuideIds;
      const eligible = matches.filter(({ member, id: node, baseline, inherited }) => node !== id &&
        (generatedPath || (!inherited && !endpointPair(member).includes(node))) &&
        roadPlane(member, node) === plane && nearestOnPoints(baseline, point)?.d <= EPSILON);
      if (eligible.length === 1) {
        addPeer(eligible[0].point, branch, id);
        markMemberAttachment(eligible[0].point, eligible[0].member, eligible[0].id);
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
    return endpointRoad(branch) && endpointPair(branch).includes(peer.node) &&
      endpoint && distance(point, endpoint) <= EPSILON && roadPlane(branch, peer.node) === plane;
  });
}
