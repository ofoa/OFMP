const rad = Math.PI / 180;
const root2 = Math.SQRT2;

export function mollweideFrame(keys = {}) {
  const citation = [keys.GTCitationGeoKey, keys.PCSCitationGeoKey, keys.ProjectedCSTypeGeoKey].join(' ');
  if (!/mollweide|\b54009\b/i.test(citation)) return null;
  const parameter = (name, fallback = 0) => {
    const match = citation.match(new RegExp('"' + name + '"\\s*,\\s*([-+.0-9e]+)', 'i'));
    const value = match && Number(match[1]);
    return Number.isFinite(value) ? value : fallback;
  };
  return { kind: 4, radius: keys.GeogSemiMajorAxisGeoKey || 6378137,
    centralMeridian: parameter('Central_Meridian'), east: parameter('False_Easting'), north: parameter('False_Northing') };
}

export function mollweideForward(longitude, latitude, frame) {
  const lon = rad * (longitude - frame.centralMeridian), lat = latitude * rad;
  let theta = lat;
  if (Math.abs(latitude) >= 89.999999) theta = Math.sign(latitude) * Math.PI / 2;
  else for (let i = 0; i < 24; i++) {
    const change = (2 * theta + Math.sin(2 * theta) - Math.PI * Math.sin(lat)) / (2 + 2 * Math.cos(2 * theta));
    theta -= change;
    if (Math.abs(change) < 1e-12) break;
  }
  return { x: frame.east + 2 * root2 / Math.PI * frame.radius * lon * Math.cos(theta),
    y: frame.north + root2 * frame.radius * Math.sin(theta) };
}

export function mollweideInverse(x, y, frame) {
  const sine = Math.max(-1, Math.min(1, (y - frame.north) / (root2 * frame.radius)));
  const theta = Math.asin(sine), latitude = Math.asin((2 * theta + Math.sin(2 * theta)) / Math.PI) / rad;
  const relative = (x - frame.east) / (2 * root2 / Math.PI * frame.radius * Math.cos(theta) * rad);
  return [frame.centralMeridian + Math.max(-180, Math.min(180, relative)), latitude];
}
