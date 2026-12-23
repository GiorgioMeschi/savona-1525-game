import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { animateCharacter, attackClipTime } from './characters.js';
import { GUARD_WEAPONS, WEAPONS } from './combat.js';

test('both character GLBs include their rig, textures and gameplay clips', async () => {
  for (const [name, license] of [['Ranger', /CC0[- ]1\.0/], ['KnightArmour', /soidev, CC BY 4\.0/]]) {
    const bytes = await readFile(new URL(`./assets/characters/${name}.glb`, import.meta.url));
    assert.equal(bytes.toString('ascii', 0, 4), 'glTF');
    const model = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
    assert.match(model.asset.copyright, license);
    assert.equal(model.skins.length, 1);
    if (name === 'KnightArmour') {
      assert.deepEqual(model.meshes.map(mesh => mesh.name), ['KnightCloth', 'KnightPlate']);
      assert.ok(model.nodes.filter(node => node.mesh !== undefined).every(node => node.skin === 0));
      for (const mesh of model.meshes) {
        assert.ok(mesh.primitives.every(({ attributes }) =>
          attributes.JOINTS_0 !== undefined && attributes.WEIGHTS_0 !== undefined));
      }
    }
    assert.ok(model.images.every(image => image.bufferView !== undefined));
    const names = new Set(model.animations.map(clip => clip.name));
    for (const clip of ['Idle', 'Walk', 'Run', 'Attack', 'Hit', 'Death']) assert.ok(names.has(clip));
  }
});

test('all weapon timings reach the same authored contact pose at impact', () => {
  for (const attack of [...Object.values(GUARD_WEAPONS), ...WEAPONS]) {
    const impact = .57;
    const duration = .9;
    const contact = attackClipTime(attack.windup, attack, duration, impact);
    assert.equal(attackClipTime(0, attack, duration, impact), 0);
    assert.equal(contact, impact * duration);
    assert.ok(attackClipTime(attack.windup - .01, attack, duration, impact) < contact);
    assert.ok(attackClipTime(attack.windup + .01, attack, duration, impact) > contact);
    assert.equal(attackClipTime(attack.duration, attack, duration, impact), duration);
  }
});

test('starter sword pauses in the windup and still hits at the authored contact pose', () => {
  const attack = WEAPONS[0];
  const sample = progress => attackClipTime(progress * attack.windup, attack, 1, .57, true);
  assert.ok(sample(.45) > sample(.25));
  assert.ok(sample(.72) - sample(.45) < sample(.95) - sample(.72));
  assert.ok(sample(.999) < .57);
  assert.equal(sample(1), .57);
  assert.equal(attackClipTime(attack.duration, attack, 1, .57, true), 1);
});

test('switching between walk and run preserves the stride phase', () => {
  const pose = duration => ({ duration, tracks: [], unkeyed: [] });
  const rig = {
    poses: new Map([['Walk', pose(1.2)], ['Run', pose(.8)]]),
    previous: new Map(), clipName: 'Walk', clipTime: .6,
    wrapper: { rotation: {}, position: {} }
  };
  const sword = WEAPONS[0];
  const unit = { model: { rig }, health: 100, speed: 5.4, swing: sword.duration, hitAt: -Infinity };
  animateCharacter(unit, 1, .02, sword);
  assert.equal(rig.clipName, 'Run');
  assert.ok(Math.abs(rig.clipTime - .42) < 1e-10);

  unit.speed = 2;
  animateCharacter(unit, 1.02, .02, sword);
  assert.equal(rig.clipName, 'Walk');
  assert.ok(Math.abs(rig.clipTime - .65) < 1e-10);
});

test('equipment GLBs include the modeled parts and fit the attachment axes', async () => {
  for (const [file, parts] of [
    ['sword', ['blade', 'guard', 'grip', 'pommel']],
    ['shield', ['blank', 'face', 'boss', 'cross']],
    ['pouch', ['bag', 'flap', 'clasp']],
    ['mace', ['shaft', 'head', 'flange_1', 'flange_6']],
    ['spear', ['head', 'shaft', 'socket', 'foot']],
    ['bow', ['stave', 'binding', 'top_nock', 'bottom_nock']]
  ]) {
    const bytes = await readFile(new URL(`./assets/gear/${file}.glb`, import.meta.url));
    assert.equal(bytes.toString('ascii', 0, 4), 'glTF');
    const model = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
    const names = new Set(model.nodes.filter(node => node.mesh !== undefined).map(node => node.name));
    for (const part of parts) assert.ok(names.has(part), `${file} is missing ${part}`);
    const piece = model.nodes.find(node => node.name === parts[0]);
    const index = model.meshes[piece.mesh].primitives[0].attributes.POSITION;
    const { min, max } = model.accessors[index];
    if (file === 'sword') assert.ok(max[1] > .85 && max[1] - min[1] > max[0] - min[0]);
    if (file === 'shield') assert.ok(max[1] - min[1] < max[0] - min[0]);
  }
});
