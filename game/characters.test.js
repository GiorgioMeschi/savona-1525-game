import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { attackClipTime } from './characters.js';
import { GUARD_SWING, WEAPONS } from './combat.js';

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
  for (const attack of [GUARD_SWING, ...WEAPONS]) {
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
