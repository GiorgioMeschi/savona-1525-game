// Coordinates are in the reconstruction's world space. Elevations anchor points
// to the intended ground level where the city has overlapping surfaces.
export const HARBOR = [242, 1.82, -281];
export const PRIAMAR = [-12, 24.7, -50];

export const GUARDS = [
  { route: [[160, 12.75, -233], [155, 14.22, -220]], gold: 9, weapon: 'mace' },
  { route: [[88, 12.24, -188], [83, 11.95, -187.5]], gold: 10, weapon: 'spear' },
  { route: [[4, 16.52, -137], [3, 14.38, -151]], gold: 12, weapon: 'bow' },
  { route: [[7, 23.02, -98], [3, 23.48, -84]], gold: 14 },
  { route: [[3, 23.51, -73], [-3, 23.81, -64]], gold: 15, weapon: 'spear' },
  { route: [[-14, 24.73, -50], [-10, 24.41, -58]], gold: 17, weapon: 'mace' },
  { route: [[-37, 25.35, -39], [-32, 25.73, -35]], gold: 20, weapon: 'spear' },
  { route: [[-35, 26.04, -22], [-42, 25.71, -18]], gold: 20, weapon: 'bow' },
  { route: [[41, 26.47, -42], [39, 26.35, -39]], gold: 22, weapon: 'mace' },
  { route: [[212, 1.94, -280], [208, 1.94, -280]], gold: 8, weapon: 'mace' },
  // Outer quays, Brandale and streets west and east of the hill.
  { route: [[287, 1.94, -345], [289, 1.94, -337]], gold: 10, weapon: 'spear' },
  { route: [[267, 1.78, -385], [265, 1.78, -392]], gold: 13 },
  { route: [[85, 5.87, -328], [95, 5.43, -326]], gold: 13, weapon: 'bow' },
  { route: [[5, 5.24, -278], [8, 5.30, -278]], gold: 11 },
  { route: [[-57, 7.15, -199], [-54, 7.24, -199]], gold: 13, weapon: 'mace' },
  { route: [[129, 14.36, -197], [132, 14.54, -198]], gold: 14 },
  { route: [[177, 9.71, -254], [179, 11.11, -251]], gold: 12 },
  { route: [[34, 15.58, -143], [38, 16.01, -142]], gold: 15 },
  { route: [[-53, 16.89, -105], [-47, 17.92, -103]], gold: 16 }
];

export const CHESTS = [
  { at: [235.5, 1.93, -281], gold: 10 },
  { at: [114, 12.06, -206], gold: 22 },
  { at: [10, 18.54, -126], gold: 36 },
  { at: [-12, 24.7, -53], gold: 72 },
  { at: [-30, 26.04, -25], gold: 105, weapon: 'bow' },
  { at: [40, 26.4, -41], gold: 95 },
  { at: [293, 1.86, -321], gold: 18, weapon: 'mace' },
  { at: [263, 1.78, -397], gold: 28 },
  { at: [78, 6.22, -323], gold: 40 },
  { at: [42, 5.85, -280], gold: 27 },
  { at: [-54, 7.24, -199], gold: 34 },
  { at: [126, 14.2, -196], gold: 51, weapon: 'spear' },
  { at: [39, 16.66, -139], gold: 44 },
  { at: [-50, 17.41, -104], gold: 46 }
];

export function makeTerrain(Vector, raycast) {
  const origin = new Vector();
  const direction = new Vector();
  const down = new Vector(0, -1, 0);

  function ground(x, y, z, rise, drop) {
    return raycast(origin.set(x, y + rise, z), down, rise + drop)?.point.y;
  }

  function place(position, [x, y, z]) {
    position.set(x, ground(x, y, z, 1.2, 1.4) ?? y, z);
    return position;
  }

  function step(position, dx, dz, radius) {
    const distance = Math.hypot(dx, dz);
    if (distance < .00001) return false;
    const x = position.x + dx;
    const z = position.z + dz;
    const y = ground(x, position.y, z, .46, .74);
    if (y === undefined || y < .45) return false;
    direction.set(dx / distance, 0, dz / distance);
    for (const height of [.59, 1.34]) {
      origin.set(position.x, Math.max(position.y, y) + height, position.z);
      if (raycast(origin, direction, distance + radius)) return false;
    }
    position.set(x, y, z);
    return true;
  }

  function move(position, dx, dz, radius = .32) {
    if (step(position, dx, dz, radius)) return true;
    if (!dx || !dz) return false;
    const movedX = step(position, dx, 0, radius);
    return step(position, 0, dz, radius) || movedX;
  }

  function trace(from, to, startHeight = 0, endHeight = 0) {
    origin.set(from.x, from.y + startHeight, from.z);
    direction.set(to.x, to.y + endHeight, to.z).sub(origin);
    const distance = direction.length();
    return distance > 0 ? raycast(origin, direction.multiplyScalar(1 / distance), distance) : undefined;
  }

  return { place, move, trace };
}
