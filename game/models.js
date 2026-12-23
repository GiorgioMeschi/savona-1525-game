import { animateCharacter, attachShield, instantiateCharacter } from './characters.js';
import { GUARD_HEALTH } from './combat.js';

export function makeModels({ Group, Mesh, Box, Cylinder, Sphere, Material, Plane, BasicMaterial, CanvasTexture }, characters) {
  const cube = new Box(1, 1, 1);
  const round = new Cylinder(.5, .5, 1, 10);
  const ball = new Sphere(.5, 10, 7);
  const color = (value, metalness = 0, emissive = 0) =>
    new Material({ color: value, roughness: .8, metalness, emissive });
  const navy = color(0x28586e);
  const leather = color(0x3e2d24);
  const steel = color(0x929e9f, .52);
  const wood = color(0x643a20);
  const gold = color(0xddab45, .35, 0x684008);
  const danger = color(0xda6735, 0, 0x8a2c15);
  const impact = color(0xffbb60, 0, 0xc65319);
  const harbor = color(0x52baa6, 0, 0x1c655a);
  const shadow = new Material({
    color: 0x242122, transparent: true, opacity: .31, depthWrite: false
  });
  const lockLight = color(0xffcc72, .24, 0xc07b23);
  const glowPlane = new Plane(1, 1);
  const barTrack = new BasicMaterial({ color: 0x241817, toneMapped: false });
  const barFill = new BasicMaterial({ color: 0xf47365, toneMapped: false });
  const targetMark = new BasicMaterial({ color: 0x88f6e8, toneMapped: false });
  const hitLight = new BasicMaterial({ color: 0xffc7aa, toneMapped: false });
  const chestLight = glowMaterial(0xffc46a, [[0, .64], [.25, .48], [.56, .17], [1, 0]]);
  const dodgeLight = glowMaterial(0x82f4ea, [[0, 0], [.45, .05], [.64, .2], [.76, .9], [.84, .54], [1, 0]]);

  function glowMaterial(color, stops) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const context = canvas.getContext('2d');
    const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
    for (const [stop, opacity] of stops) gradient.addColorStop(stop, `rgba(255,255,255,${opacity})`);
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 64);
    return new BasicMaterial({
      color, map: new CanvasTexture(canvas), transparent: true, depthWrite: false, toneMapped: false
    });
  }

  function part(parent, geometry, material, x, y, z, width, height, depth) {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(width, height, depth);
    parent.add(mesh);
    return mesh;
  }

  function joint(parent, x, y, z) {
    const group = new Group();
    group.position.set(x, y, z);
    parent.add(group);
    return group;
  }

  function equip(model, name) {
    if (model.weaponName === name) return;
    model.weaponName = name;
    const weapon = model.weapon;
    weapon.clear();
    part(weapon, cube, leather, 0, -.018, 0, .085, .22, .09);
    if (name === 'mace') {
      part(weapon, round, wood, 0, .45, 0, .10, .89, .10);
      part(weapon, ball, steel, 0, .94, 0, .37, .41, .37);
      part(weapon, round, steel, 0, .94, 0, .42, .15, .42);
      return;
    }
    const length = name === 'dagger' ? .40 : name === 'longsword' ? 1.18 : .82;
    const width = name === 'longsword' ? .14 : .115;
    part(weapon, cube, gold, 0, .10, 0, name === 'dagger' ? .20 : .31, .068, .09);
    part(weapon, cube, steel, 0, .13 + length / 2, 0, width, length, .059);
    part(weapon, cube, steel, 0, .132 + length, 0, width * .7, width * .7, .058).rotation.z = Math.PI / 4;
  }

  function actor(parent, isPlayer) {
    const root = joint(parent, 0, 0, 0);
    part(root, round, shadow, 0, .022, 0, 1.08, .01, .85);
    const windup = part(root, round, danger, 0, .035, 0, 1.27, .019, 1.27);
    windup.visible = false;
    const rig = instantiateCharacter(joint(root, 0, 0, 0), isPlayer ? characters.player : characters.soldier);
    for (const mesh of rig.meshes) mesh.receiveShadow = true;
    const model = { root, windup, rig };
    model.weapon = joint(rig.weaponHand, .015, .078, .025);
    model.weapon.rotation.x = Math.PI * .66;
    equip(model, 'sword');
    if (isPlayer) {
      const shield = joint(rig.shieldHand, .06, .07, .015);
      shield.rotation.z = Math.PI / 2;
      part(shield, round, leather, 0, 0, 0, .47, .095, .55);
      part(shield, round, navy, 0, .05, 0, .405, .038, .48);
      part(shield, ball, steel, 0, .083, 0, .14, .095, .14);
      attachShield(rig, shield);
    } else {
      model.baseMaterials = rig.meshes.map(mesh => mesh.material);
      model.flashing = false;
      model.indicator = joint(root, 0, rig.indicatorHeight, 0);
      part(model.indicator, glowPlane, barTrack, 0, 0, 0, .82, .10, 1);
      model.healthFill = part(model.indicator, glowPlane, barFill, 0, 0, .012, .74, .054, 1);
      model.lockMark = part(model.indicator, glowPlane, targetMark, 0, .17, .012, .13, .13, 1);
      model.lockMark.rotation.z = Math.PI / 4;
      model.indicator.visible = false;
    }
    return model;
  }

  function showGuardStatus(guard, time, engaged, locked, view) {
    const { model } = guard;
    const flashing = time < guard.hitFlashUntil;
    if (flashing !== model.flashing) {
      model.rig.meshes.forEach((mesh, index) => {
        mesh.material = flashing ? hitLight : model.baseMaterials[index];
      });
      model.flashing = flashing;
    }
    model.indicator.visible = guard.health > 0 && (engaged || locked);
    if (!model.indicator.visible) return;
    const width = .74 * guard.health / GUARD_HEALTH;
    model.healthFill.scale.x = width;
    model.healthFill.position.x = (width - .74) / 2;
    model.lockMark.visible = locked;
    model.indicator.quaternion.copy(model.root.quaternion).invert().multiply(view.quaternion);
  }

  function animate(unit, time, dt, swing, tell = false, imminent = false) {
    const { root, windup } = unit.model;
    root.rotation.y = unit.yaw;
    windup.visible = tell && unit.health > 0;
    if (windup.visible) {
      const size = imminent ? 1.55 : 1.27 + .15 * Math.sin((time + unit.index) * 20);
      windup.scale.set(size, .019, size);
      windup.material = imminent ? impact : danger;
    }
    return animateCharacter(unit, time, dt, swing);
  }

  function chest(parent) {
    const root = joint(parent, 0, 0, 0);
    part(root, cube, wood, 0, .22, 0, .9, .44, .54);
    const lid = joint(root, 0, .44, -.27);
    part(lid, cube, wood, 0, .065, .27, .92, .13, .57);
    for (const x of [-.32, .32]) {
      part(root, cube, steel, x, .22, .277, .075, .43, .018);
      part(lid, cube, steel, x, .138, .27, .075, .023, .58);
    }
    const latch = part(root, cube, gold, 0, .39, .294, .16, .15, .047);
    const glow = part(root, glowPlane, chestLight, 0, .69, 0, 1.6, 1.6, 1);
    glow.visible = false;
    return { root, lid, latch, glow };
  }

  function highlightChest({ root, glow, latch }, range, time, view) {
    glow.visible = range < 7;
    latch.material = glow.visible ? lockLight : gold;
    if (!glow.visible) return;
    const size = (.8 + .95 * (1 - range / 7)) * (1 + .11 * Math.sin(time * 4));
    glow.scale.set(size, size, 1);
    glow.quaternion.copy(root.quaternion).invert().multiply(view.quaternion);
  }

  function dodgePulse(parent) {
    const pulse = part(parent, glowPlane, dodgeLight, 0, .08, 0, 1, 1, 1);
    pulse.rotation.x = -Math.PI / 2;
    pulse.visible = false;
    return pulse;
  }

  function animateDodgePulse(pulse, age) {
    const progress = age / .43;
    pulse.visible = progress >= 0 && progress < 1;
    if (!pulse.visible) return;
    pulse.scale.set(1.45 + progress * 2.75, 1.45 + progress * 2.75, 1);
    pulse.material.opacity = 1 - progress;
  }

  function coins(parent) {
    const root = joint(parent, 0, 0, 0);
    for (let i = 0; i < 3; i++) {
      const coin = part(root, round, gold, (i - 1) * .14, .11 + i * .06,
        Math.sin(i * 2) * .16, .21, .055, .21);
      coin.rotation.z = i * .29;
    }
    return root;
  }

  function dock(parent) {
    const root = joint(parent, 0, 0, 0);
    part(root, round, harbor, 0, .045, 0, 2.5, .03, 2.5);
    part(root, round, wood, 1.3, 1.1, 0, .12, 2.2, .12);
    part(root, cube, harbor, 1.65, 1.92, 0, .72, .49, .045);
    return root;
  }

  return { actor, animate, showGuardStatus, chest, highlightChest, dodgePulse, animateDodgePulse, coins, dock, equip };
}
