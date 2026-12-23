import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceSwing, beginDodge, chooseLockTarget, collectGold, createScore, DODGE_COST, GUARD_SWING, MAX_HEALTH,
  MAX_STAMINA, receiveHit, recoverStamina, spendStamina, totalGold, WEAPONS } from './combat.js';

const playerAtOrigin = () => ({
  position: { x: 0, y: 1, z: 0 },
  yaw: 0, health: MAX_HEALTH, invulnerable: 0, dash: 0, blocking: false,
  weapon: 0, swing: WEAPONS[0].duration, stamina: MAX_STAMINA
});

test('a swing resolves once when its windup ends', () => {
  const player = { swing: 0 };
  const sword = WEAPONS[0];
  assert.equal(advanceSwing(player, sword, sword.windup - .04), false);
  assert.equal(advanceSwing(player, sword, .05), true);
  assert.equal(advanceSwing(player, sword, sword.duration), false);
  assert.equal(player.swing, sword.duration);
});

test('lock-on favors the center of the view and skips unavailable soldiers', () => {
  const guard = (distance, x, options = {}) => ({
    health: 100, position: { x: 0, y: 1, z: distance, screen: { x, y: 0, z: .8 } }, ...options
  });
  const player = playerAtOrigin();
  const near = guard(4, .45);
  const centered = guard(8, .12);
  const blocked = guard(3, 0);
  const dead = guard(1, 0, { health: 0 });
  const distant = guard(30, 0);
  const offscreen = guard(2, 1.1);
  const project = position => position.screen;
  assert.equal(chooseLockTarget([near, centered, blocked, dead, distant, offscreen],
    player.position, project, soldier => soldier !== blocked), centered);
  assert.equal(chooseLockTarget([dead, distant, offscreen], player.position, project, () => true), null);
});

test('weapon attacks have different stamina costs and cannot overspend', () => {
  const player = playerAtOrigin();
  for (const weapon of WEAPONS) {
    player.stamina = weapon.cost - 1;
    assert.equal(spendStamina(player, weapon.cost), false);
    assert.equal(player.stamina, weapon.cost - 1);
    player.stamina = MAX_STAMINA;
    assert.equal(spendStamina(player, weapon.cost), true);
    assert.equal(player.stamina, MAX_STAMINA - weapon.cost);
  }
});

test('stamina recovers standing or walking and pauses during a combat action', () => {
  const player = playerAtOrigin();
  player.stamina = 50;
  player.swing = 0;
  recoverStamina(player, 1);
  player.swing = WEAPONS[0].duration;
  player.blocking = true;
  recoverStamina(player, 1);
  player.blocking = false;
  player.dash = .2;
  recoverStamina(player, 1);
  assert.equal(player.stamina, 50);
  player.dash = 0;
  recoverStamina(player, 1);
  assert.ok(player.stamina > 50);
  const resting = player.stamina;
  player.speed = 5.4;
  recoverStamina(player, 1);
  assert.ok(player.stamina > resting);
  recoverStamina(player, 2);
  assert.equal(player.stamina, MAX_STAMINA);
});

test('a late dodge against a threatening strike costs nothing even at zero stamina', () => {
  const player = playerAtOrigin();
  const guard = { health: 100, swing: GUARD_SWING.windup - .20 };
  player.stamina = 0;
  assert.equal(beginDodge(player, [guard], () => true), 'perfect');
  assert.equal(player.stamina, 0);
  assert.ok(player.dash > 0);
  assert.equal(beginDodge(player, [guard], () => true), 'active');
});

test('ordinary dodges can start as soon as the previous one ends if stamina remains', () => {
  const player = playerAtOrigin();
  player.stamina = DODGE_COST * 2;
  assert.equal(beginDodge(player, [], () => false), 'dash');
  assert.equal(beginDodge(player, [], () => false), 'active');
  assert.equal(player.stamina, DODGE_COST);
  player.dash = 0;
  assert.equal(beginDodge(player, [], () => false), 'dash');
  assert.equal(player.stamina, 0);
  player.dash = 0;
  assert.equal(beginDodge(player, [], () => false), 'exhausted');
});

test('early, late and obstructed dodges pay the regular cost', () => {
  for (const [sinceImpact, clear] of [[-.23, true], [.01, true], [-.10, false]]) {
    const player = playerAtOrigin();
    assert.equal(beginDodge(player, [{ health: 100, swing: GUARD_SWING.windup + sinceImpact }], () => clear), 'dash');
    assert.equal(player.stamina, MAX_STAMINA - DODGE_COST);
  }
  const player = playerAtOrigin();
  player.stamina = DODGE_COST - 1;
  assert.equal(beginDodge(player, [], () => true), 'exhausted');
  assert.equal(player.dash, 0);
  assert.equal(player.stamina, DODGE_COST - 1);
});

test('a raised shield stops a frontal strike and leaves the back exposed', () => {
  const player = playerAtOrigin();
  player.blocking = true;
  assert.equal(receiveHit(player, { position: { x: 0, z: 1 } }), 'blocked');
  assert.equal(player.health, MAX_HEALTH);
  assert.equal(receiveHit(player, { position: { x: 0, z: -1 } }), 'hit');
  assert.equal(player.health, MAX_HEALTH - GUARD_SWING.damage);
});

test('dashing and recent hits prevent damage and health stops at zero', () => {
  const player = playerAtOrigin();
  const guard = { position: { x: 0, z: 1 } };
  player.dash = .2;
  assert.equal(receiveHit(player, guard), 'miss');
  player.dash = 0;
  assert.equal(receiveHit(player, guard), 'hit');
  assert.equal(receiveHit(player, guard), 'miss');
  for (let i = 0; i < 6; i++) {
    player.invulnerable = 0;
    assert.equal(receiveHit(player, guard), i < 5 ? 'hit' : 'dead');
  }
  player.invulnerable = 0;
  assert.equal(receiveHit(player, guard), 'miss');
  assert.equal(player.health, 0);
});

test('gold from distinct sources counts once and a new run starts at zero', () => {
  const score = createScore();
  const chest = { id: 'chest-0', gold: 70, source: 'chests' };
  assert.equal(collectGold(score, chest), true);
  assert.equal(collectGold(score, chest), false);
  assert.equal(collectGold(score, { id: 'soldier-0', gold: 15, source: 'soldiers' }), true);
  assert.equal(score.chests, 70);
  assert.equal(score.soldiers, 15);
  assert.equal(totalGold(score), 85);
  assert.equal(totalGold(createScore()), 0);
});
