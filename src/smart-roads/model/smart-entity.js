// A smart entity is the object that itself represents a smart relationship
// (for example a composite-road design centreline). Physical parts generated
// from it are ordinary paths/areas and keep their geometric identity.
//
// Extensibility: any future kind of smart object (including a smart child of a
// smart parent) simply exposes its own `enabled` flag here. Callers only ask
// "is this object itself smart?", never "does this object belong to a smart
// object?", so deeper smart hierarchies need no UI changes.
export function isSmartEntity(feature) {
  return feature?.extensions?.smartRoad?.enabled === true;
}
