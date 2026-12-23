import { animateCharacter, attachShield, easePose, instantiateCharacter } from './characters.js';
import { GUARD_HEALTH, WEAPONS } from './combat.js';

const STARTER_GRIP = .76;
const STARTER_CONTACT_GRIP = -.34;

export async function loadGear(Loader) {
  const loader = new Loader();
  const names = [...WEAPONS.map(({ name }) => name), 'shield', 'pouch'];
  const parts = await Promise.all(names.map(async name => {
    const { scene } = await loader.loadAsync(new URL(`./assets/gear/${name}.glb`, import.meta.url).href);
    return [name, scene];
  }));
  return Object.fromEntries(parts);
}

export function makeModels({ Group, Mesh, Vector, Box, Cylinder, Material, Plane, BasicMaterial, CanvasTexture }, characters, gear) {
  const cube = new Box(1, 1, 1);
  const round = new Cylinder(.5, .5, 1, 10);
  const color = (value, metalness = 0, emissive = 0) =>
    new Material({ color: value, roughness: .8, metalness, emissive });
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
  const stringMaterial = color(0xc9ae78);
  const fletching = color(0xd0b695);
  const up = new Vector(0, 1, 0);
  const direction = new Vector();
  const shoulder = new Vector();
  const handPosition = new Vector();
  const rotation = new Group().quaternion;
  const inverse = rotation.clone();
  const correction = rotation.clone();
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
    const { weapon, rig } = model;
    weapon.clear();
    (name === 'bow' ? rig.shieldHand : rig.weaponHand).add(weapon);
    weapon.rotation.set(name === 'sword' ? STARTER_GRIP : .50, 0, 0);
    weapon.add(gear[name].clone(true));
    if (rig.block) rig.block.shield.visible = name !== 'bow';
    model.bow = null;
    if (name === 'bow') {
      model.bow = {
        top: part(weapon, round, stringMaterial, 0, .34, -.115, .012, .68, .012),
        bottom: part(weapon, round, stringMaterial, 0, -.34, -.115, .012, .68, .012),
        nocked: arrow(weapon)
      };
      model.bow.nocked.visible = false;
    }
  }

  function actor(parent, isPlayer, name) {
    const root = joint(parent, 0, 0, 0);
    part(root, round, shadow, 0, .022, 0, 1.08, .01, .85);
    const windup = part(root, round, danger, 0, .035, 0, 1.27, .019, 1.27);
    windup.visible = false;
    const rig = instantiateCharacter(joint(root, 0, 0, 0), isPlayer ? characters.player : characters.soldier);
    for (const mesh of rig.meshes) mesh.receiveShadow = true;
    const model = { root, windup, rig };
    model.weapon = joint(rig.weaponHand, .015, .078, .025);
    if (isPlayer) {
      const shield = joint(rig.shieldHand, .06, .07, .015);
      shield.rotation.z = Math.PI / 2;
      shield.add(gear.shield.clone(true));
      attachShield(rig, shield);
      const pouch = gear.pouch.clone(true);
      pouch.position.set(-.23, .95, -.17);
      pouch.rotation.y = -2.35;
      rig.wrapper.add(pouch);
      rig.pelvis.attach(pouch);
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
    equip(model, name);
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

  function aimArm(arm, hand, x, y, z, weight) {
    // Work in the upper arm's parent space so rotation follows the animated torso.
    arm.parent.getWorldQuaternion(inverse).invert();
    direction.set(x, y, z).applyQuaternion(rotation).applyQuaternion(inverse).normalize();
    hand.getWorldPosition(handPosition);
    arm.getWorldPosition(shoulder);
    handPosition.sub(shoulder).applyQuaternion(inverse).normalize();
    correction.setFromUnitVectors(handPosition, direction);
    arm.quaternion.premultiply(inverse.identity().slerp(correction, weight));
  }

  function stretchString(segment, nock, tipY) {
    direction.set(-nock.x, tipY - nock.y, -.115 - nock.z);
    segment.position.set(nock.x / 2, (tipY + nock.y) / 2, (nock.z - .115) / 2);
    segment.scale.y = direction.length();
    segment.quaternion.setFromUnitVectors(up, direction.normalize());
  }

  function pointWeapon(rig, weapon, x, y, z, weight) {
    direction.set(x, y, z).normalize();
    correction.setFromUnitVectors(up, direction).premultiply(rotation);
    rig.weaponHand.getWorldQuaternion(inverse).invert();
    weapon.quaternion.slerp(inverse.multiply(correction), weight);
  }

  function poseWeapon(unit, swing) {
    const { root, rig, weapon, weaponName, bow } = unit.model;
    const active = unit.health > 0 && unit.swing < swing.duration;
    const before = unit.swing < swing.windup;
    const windup = active && before ? unit.swing / swing.windup : 0;
    const contact = active ? (before ? windup :
      (swing.duration - unit.swing) / (swing.duration - swing.windup)) : 0;
    const { step } = swing;
    if (weaponName === 'sword') {
      weapon.rotation.x = STARTER_GRIP + (STARTER_CONTACT_GRIP - STARTER_GRIP) * contact ** 2;
    } else if (weaponName === 'mace') {
      weapon.rotation.x = .55 - 1.07 * contact ** 2;
    } else if (active && weaponName === 'spear') {
      root.getWorldQuaternion(rotation);
      const thrust = contact ** 4;
      const weight = easePose(Math.min(1, contact * 4));
      const height = step === 1 ? -.34 : step === 2 ? .29 : 0;
      const draw = step === 1 ? .24 : step === 2 ? -.16 : 0;
      aimArm(rig.weaponArm, rig.weaponHand, -.27 + draw, -.58 + (.53 + height) * thrust,
        .46 + .50 * thrust, weight);
      weapon.rotation.set(.50, 0, 0);
      pointWeapon(rig, weapon, draw * (1 - thrust), .43 + (-.45 + height) * thrust, 1, weight);
    } else if (weaponName === 'spear') {
      weapon.rotation.set(.50, 0, 0);
    } else if (bow) {
      const weight = easePose(Math.min(1, contact * 2.4));
      weapon.rotation.set(.42, 0, -.13);
      if (weight) {
        const cant = step === 1 ? .49 : step === 2 ? -.24 : 0;
        const height = step === 1 ? -.22 : step === 2 ? .24 : 0;
        root.getWorldQuaternion(rotation);
        aimArm(rig.shieldArm, rig.shieldHand, .15 + cant * .25, -.03 + height, 1, weight);
        aimArm(rig.weaponArm, rig.weaponHand, .65, .05 + height + .25 * windup, 1 - .9 * windup, weight);
        rig.shieldHand.getWorldQuaternion(inverse).invert();
        weapon.quaternion.slerp(inverse.multiply(rotation), weight);
        weapon.rotateZ(cant * weight);
      }
      const nock = bow.nocked.position.set(0, 0, -.115);
      if (windup > .30) {
        rig.weaponHand.getWorldPosition(handPosition);
        weapon.worldToLocal(handPosition);
        nock.lerp(handPosition, Math.min(1, (windup - .30) / .30));
      }
      stretchString(bow.top, nock, .68);
      stretchString(bow.bottom, nock, -.68);
      bow.nocked.visible = windup > .30;
    }
    if (active && step > 0 && (weaponName === 'sword' || weaponName === 'mace')) {
      root.getWorldQuaternion(rotation);
      const weight = easePose(Math.min(1, contact * 3.8));
      const sweep = (before ? -1 : 1) * (1 - contact);
      if (step === 1) {
        // Backhand paths open across the body and finish on the weapon side.
        aimArm(rig.weaponArm, rig.weaponHand, -.13 - .93 * sweep, .07, .82, weight);
        pointWeapon(rig, weapon, -1.35 * sweep, .16, 1, weight);
      } else {
        // The finisher raises the weapon, then cuts down through the contact frame.
        const height = before ? 1 - .98 * contact : -.70 + .72 * contact;
        aimArm(rig.weaponArm, rig.weaponHand, -.29, height, .76, weight);
        pointWeapon(rig, weapon, -.13, height * 1.6 - .30, 1, weight);
      }
    }
  }

  function animate(unit, time, dt, swing, tell = false, imminent = false) {
    const { root, windup } = unit.model;
    const turn = unit.yaw - root.rotation.y;
    const turnWeight = -Math.expm1(-24 * dt);
    root.rotation.y = dt ? root.rotation.y + Math.atan2(Math.sin(turn), Math.cos(turn)) * turnWeight : unit.yaw;
    windup.visible = tell && unit.health > 0;
    if (windup.visible) {
      const size = imminent ? 1.55 : 1.27 + .15 * Math.sin((time + unit.index) * 20);
      windup.scale.set(size, .019, size);
      windup.material = imminent ? impact : danger;
    }
    const finished = animateCharacter(unit, time, dt, swing);
    poseWeapon(unit, swing);
    return finished;
  }

  function arrow(parent) {
    const root = joint(parent, 0, 0, 0);
    part(root, cube, wood, 0, 0, .29, .026, .026, .58);
    part(root, cube, steel, 0, 0, .60, .058, .042, .10);
    part(root, cube, fletching, 0, 0, .065, .075, .017, .13);
    part(root, cube, fletching, 0, 0, .065, .017, .075, .13);
    return root;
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

  function guardLoot(parent, weapon) {
    const root = joint(parent, 0, 0, 0);
    for (let i = 0; i < 3; i++) {
      const coin = part(root, round, gold, (i - 1) * .14, .11 + i * .06,
        Math.sin(i * 2) * .16, .21, .055, .21);
      coin.rotation.z = i * .29;
    }
    const dropped = gear[weapon].clone(true);
    dropped.position.set(.35, .065, -.33);
    dropped.rotation.set(Math.PI / 2, 0, Math.PI / 5, 'YXZ');
    dropped.scale.setScalar(.68);
    root.add(dropped);
    return root;
  }

  function dock(parent) {
    const root = joint(parent, 0, 0, 0);
    part(root, round, harbor, 0, .045, 0, 2.5, .03, 2.5);
    part(root, round, wood, 1.3, 1.1, 0, .12, 2.2, .12);
    part(root, cube, harbor, 1.65, 1.92, 0, .72, .49, .045);
    return root;
  }

  return { actor, animate, showGuardStatus, chest, highlightChest, dodgePulse, animateDodgePulse, guardLoot, dock, equip, arrow };
}
