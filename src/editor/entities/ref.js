const REF_PATTERN = /^(osm|ofmp):(node|way|relation|assembly|text|guide):(.+)$/;

export function osmRef(kind, id) {
  return `osm:${kind}:${id}`;
}

export function ofmpRef(kind, id) {
  return `ofmp:${kind}:${id}`;
}

export function parseRef(ref) {
  const match = typeof ref === 'string' ? REF_PATTERN.exec(ref) : null;
  if (!match) return null;
  return { ns: match[1], kind: match[2], id: match[3] };
}

export function isOsmRef(ref) {
  return parseRef(ref)?.ns === 'osm';
}

export function isOfmpRef(ref) {
  return parseRef(ref)?.ns === 'ofmp';
}
