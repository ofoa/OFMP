/**
 * Stitch way node chains into closed rings. Branches are reported rather than
 * silently guessed: OSM rings can be malformed and must stay inspectable.
 *
 * Lives in the geometry layer so both relation commands and the renderer can
 * use the same ring assembly without a model -> render dependency.
 */
/**
 * A ring whose closing edge may be implicit: drawn polygons and multipolygon
 * member lines explicitly marked with `extensions.ring`. The marker keeps the
 * line representation without duplicating the first node in storage.
 */
export const isAreaRing = (feature) =>
  (feature?.geometry === 'polygon' && !feature.openPath) ||
  (feature?.geometry === 'line' && feature?.extensions?.ring === true);

/**
 * Node ring for an area feature, with the closing node made explicit.
 *
 * Drawn areas keep the closing edge implicit: the last node is not repeated.
 * Closed OSM ways (and areas imported from `.osm`) do repeat the first node.
 * Ring stitching needs one shape, so repeat the first node for implicit areas.
 */
export function closedRingNodes(feature) {
  const nodes = Array.isArray(feature?.nodes) ? [...feature.nodes] : [];
  if (
    nodes.length >= 3 &&
    isAreaRing(feature) &&
    nodes[0] !== nodes[nodes.length - 1]
  )
    nodes.push(nodes[0]);
  return nodes;
}

export function stitchChains(chains) {
  const rings = [];
  const open = [];
  const branched = [];
  const used = new Set();

  for (let index = 0; index < chains.length; index++) {
    if (used.has(index)) continue;
    used.add(index);
    const ring = [...chains[index]];
    while (ring.length > 1 && ring[0] !== ring[ring.length - 1]) {
      const end = ring[ring.length - 1];
      const next = [];
      for (let other = 0; other < chains.length; other++) {
        if (used.has(other)) continue;
        const chain = chains[other];
        if (chain.length < 2) continue;
        if (chain[0] === end) next.push({ index: other, part: chain.slice(1) });
        else if (chain[chain.length - 1] === end)
          next.push({ index: other, part: chain.slice(0, -1).reverse() });
      }
      if (!next.length) break;
      if (next.length > 1) branched.push(end);
      const pick = next[0];
      used.add(pick.index);
      ring.push(...pick.part);
    }
    if (ring.length > 2 && ring[0] === ring[ring.length - 1]) rings.push(ring);
    else if (ring.length > 1) open.push(ring);
  }
  return { rings, open, branched };
}
