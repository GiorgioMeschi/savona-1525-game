import { DODGE_DURATION, HIT_STAGGER } from './combat.js';

const CLIP_IMPACT = .55;
const BLEND_TIME = .15;
const blendTimes = { Attack: .10, Dodge: .065, Hit: .08 };

export function easePose(progress) {
  return progress * progress * (3 - 2 * progress);
}

const configs = {
  Ranger: { scale: 1, groundOffset: .05, impact: .57, deathTime: 1.4 },
  KnightArmour: { scale: 1.03, groundOffset: .04, impact: .57, deathTime: 1.4, indicatorHeight: 2.12 }
};

async function loadCharacter(loader, name) {
  const { scene, animations } = await loader.loadAsync(new URL(`./assets/characters/${name}.glb`, import.meta.url).href);
  if (name === 'KnightArmour') {
    scene.updateMatrixWorld(true);
    scene.traverse(mesh => {
      if (!mesh.isSkinnedMesh) return;
      mesh.computeBoundingSphere();
      // Allow room for the articulated armour to move beyond its idle bounds.
      mesh.boundingSphere.radius += .6;
    });
  }
  const clips = new Map(animations.map(clip => [
    clip.name, {
      duration: clip.duration,
      tracks: clip.tracks.map(track => {
        const [node, property] = track.name.split('.');
        return { node, property, interpolate: track.createInterpolant() };
      })
    }
  ]));
  return { scene, clips, config: configs[name] };
}

export async function loadCharacters(Loader) {
  const loader = new Loader();
  const [player, soldier] = await Promise.all([
    loadCharacter(loader, 'Ranger'),
    loadCharacter(loader, 'KnightArmour')
  ]);
  return { player, soldier };
}

export function instantiateCharacter(parent, asset) {
  const body = asset.scene.clone(true);
  parent.add(body);
  const { config } = asset;
  const originals = [];
  asset.scene.traverse(node => originals.push(node));
  const clones = new Map();
  let index = 0;
  body.traverse(node => clones.set(originals[index++], node));
  const skeletons = new Map();
  const meshes = [];
  for (const [source, mesh] of clones) {
    if (!source.isSkinnedMesh) continue;
    let skeleton = skeletons.get(source.skeleton);
    if (!skeleton) {
      skeleton = source.skeleton.clone();
      skeleton.bones = skeleton.bones.map(bone => clones.get(bone));
      skeletons.set(source.skeleton, skeleton);
    }
    // Every outfit piece shares the cloned joints and retains its own bind matrix.
    mesh.bind(skeleton, source.bindMatrix);
    mesh.frustumCulled = source.boundingSphere !== null;
    meshes.push(mesh);
  }
  body.scale.setScalar(config.scale);
  body.position.y = config.groundOffset ?? 0;
  const poses = new Map();
  const rest = new Map();
  for (const [name, clip] of asset.clips) {
    const tracks = clip.tracks.map(({ node, property, interpolate }) => {
      const target = body.getObjectByName(node)[property];
      if (!rest.has(target)) rest.set(target, target.clone());
      return { target, interpolate };
    });
    poses.set(name, { duration: clip.duration, tracks });
  }
  const previous = new Map([...rest].map(([target, value]) => [target, value.clone()]));
  for (const pose of poses.values()) {
    const animated = new Set(pose.tracks.map(({ target }) => target));
    pose.unkeyed = [...rest].filter(([target]) => !animated.has(target));
  }
  return {
    mesh: meshes[0], meshes, wrapper: parent, poses, previous,
    pelvis: body.getObjectByName('pelvis'),
    weaponHand: body.getObjectByName('hand_r'),
    shieldHand: body.getObjectByName('hand_l'),
    shieldArm: body.getObjectByName('upperarm_l'),
    weaponArm: body.getObjectByName('upperarm_r'),
    indicatorHeight: config.indicatorHeight,
    impact: config.impact ?? CLIP_IMPACT,
    deathTime: config.deathTime ?? poses.get('Death').duration,
    clipName: '', clipTime: 0, blend: BLEND_TIME
  };
}

export function attachShield(rig, shield) {
  const direction = shield.position.clone();
  const rotation = shield.quaternion.clone();
  rig.block = {
    shield, idle: rotation.clone(),
    front: rotation.clone().setFromAxisAngle(direction.clone().set(1, 0, 0), Math.PI / 2),
    facing: rotation.clone(), inverse: rotation.clone(), correction: rotation.clone(),
    delta: rotation.clone(), direction, forearm: direction.clone(), shoulder: direction.clone(), weight: 0
  };
}

function raiseShield(unit, elapsed, dt) {
  const { rig, root } = unit.model;
  const block = rig.block;
  if (!block) return;
  block.weight = unit.blocking
    ? Math.min(1, block.weight + dt * 12)
    : Math.max(0, block.weight - dt * 12);
  block.shield.quaternion.copy(block.idle);
  if (!block.weight) return;

  root.getWorldQuaternion(block.facing);
  rig.shieldArm.parent.getWorldQuaternion(block.inverse).invert();
  const recoil = Math.max(0, 1 - (elapsed - unit.blockHitAt) / .19);
  block.direction.set(-.32, -.30 - .23 * recoil, .90 - .32 * recoil)
    .normalize().applyQuaternion(block.facing).applyQuaternion(block.inverse);
  rig.shieldHand.getWorldPosition(block.forearm);
  rig.shieldArm.getWorldPosition(block.shoulder);
  block.forearm.sub(block.shoulder).normalize().applyQuaternion(block.inverse);
  block.correction.setFromUnitVectors(block.forearm, block.direction);
  const weight = easePose(block.weight);
  rig.shieldArm.quaternion.premultiply(block.delta.identity().slerp(block.correction, weight));
  rig.shieldHand.getWorldQuaternion(block.inverse).invert();
  block.shield.quaternion.slerp(block.inverse.multiply(block.facing).multiply(block.front), weight);
}

// Map the authored contact pose to the exact time at which gameplay applies damage.
export function attackClipTime(clock, attack, duration, impact = CLIP_IMPACT, starterSword = false) {
  if (clock < attack.windup) {
    let progress = clock / attack.windup;
    if (starterSword) {
      // Draw back, hold the raised blade briefly, then accelerate into contact.
      if (progress < .45) progress *= .53 / .45;
      else if (progress < .72) progress = .53 + (progress - .45) * .05 / .27;
      else progress = .58 + (progress - .72) * .42 / .28;
    }
    return duration * impact * progress;
  }
  const recovery = (clock - attack.windup) / (attack.duration - attack.windup);
  return duration * (impact + (1 - impact) * recovery);
}

export function animateCharacter(unit, elapsed, dt, attack) {
  const rig = unit.model.rig;
  const hitAge = elapsed - unit.hitAt;
  const attacking = unit.swing < attack.duration;
  const name = unit.health <= 0 ? 'Death' :
    attacking ? 'Attack' :
    unit.dash > 0 ? 'Dodge' :
    hitAge < HIT_STAGGER && !unit.blocking ? 'Hit' :
    unit.speed >= 3.8 ? 'Run' : unit.speed > 0 ? 'Walk' : 'Idle';
  const aimed = name === 'Attack' && (attack.name === 'spear' || attack.name === 'bow');
  const clip = rig.poses.get(aimed ? 'Idle' : name === 'Dodge' ? 'Run' : name);
  const blendTime = blendTimes[name] ?? BLEND_TIME;
  const attackStep = name === 'Attack' ? attack.step : undefined;
  if (rig.clipName !== name || rig.attackStep !== attackStep) {
    // Keep the stride phase when crossing between walk and run.
    const last = rig.clipName;
    const gaitChange = (last === 'Walk' || last === 'Run') && (name === 'Walk' || name === 'Run');
    const phase = gaitChange ? rig.clipTime / rig.poses.get(last).duration : 0;
    for (const [target, value] of rig.previous) value.copy(target);
    rig.blend = last ? 0 : blendTime;
    rig.clipName = name;
    rig.attackStep = attackStep;
    rig.clipTime = phase * clip.duration;
  }
  rig.blend = Math.min(blendTime, rig.blend + dt);
  const dodgeProgress = name === 'Dodge' ? 1 - unit.dash / DODGE_DURATION : 0;
  const dodgeLean = Math.sin(Math.PI * dodgeProgress) ** 2;
  if (aimed) {
    rig.clipTime = 0;
  } else if (name === 'Attack') {
    rig.clipTime = attackClipTime(unit.swing, attack, clip.duration, rig.impact, attack.name === 'sword' || attack.name === 'mace');
  } else if (name === 'Dodge') {
    // Sample one low push-off and recovery from the locomotion clip without cycling.
    rig.clipTime = clip.duration * (.51 + .35 * dodgeProgress);
  } else if (name === 'Hit') {
    rig.clipTime = clip.duration * hitAge / HIT_STAGGER;
  } else if (name === 'Death') {
    rig.clipTime = clip.duration * Math.min(1, (elapsed - unit.diedAt) / rig.deathTime);
  } else {
    rig.clipTime = (rig.clipTime + dt) % clip.duration;
  }
  const fade = easePose(rig.blend / blendTime);
  for (const { target, interpolate } of clip.tracks) target.fromArray(interpolate.evaluate(rig.clipTime));
  for (const [target, rest] of clip.unkeyed) target.copy(rest);
  if (fade < 1) {
    for (const [target, from] of rig.previous) {
      if (target.isQuaternion) target.slerp(from, 1 - fade);
      else target.lerp(from, 1 - fade);
    }
  }
  rig.wrapper.rotation.x = .18 * dodgeLean;
  rig.wrapper.position.y = dodgeLean ? -.055 * dodgeLean : 0;
  raiseShield(unit, elapsed, dt);
  return name === 'Death' && rig.clipTime >= clip.duration;
}
