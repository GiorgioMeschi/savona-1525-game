export const MAX_HEALTH = 100;
export const MAX_STAMINA = 100;
export const DODGE_COST = 18;
export const DODGE_DURATION = .26;
export const GUARD_HEALTH = 100;
export const LOCK_RANGE = 18;
export const HIT_STAGGER = .30;
const STAMINA_RECOVERY = 24;
const PERFECT_DODGE_WINDOW = .22;
const COMBO_LINK = .15;

// Order also determines the weapon hotkeys, from 1 to 4.
export const WEAPONS = [
  { name: 'sword', windup: .32, duration: .74, reach: 2.45, arc: .36, damage: 34, cost: 20 },
  { name: 'mace', windup: .54, duration: 1.10, reach: 2.25, arc: .43, damage: 40, cost: 28 },
  { name: 'spear', windup: .40, duration: .87, reach: 3.65, arc: .81, damage: 34, cost: 23 },
  { name: 'bow', windup: .68, duration: 1.08, reach: 20, arc: .992, damage: 23, cost: 18 }
];

// Guard windups give players time to read the weapon and react.
export const GUARD_WEAPONS = {
  sword: { name: 'sword', windup: .72, duration: 1.28, reach: 1.9, arc: .48, damage: 16 },
  mace: { name: 'mace', windup: .94, duration: 1.59, reach: 1.85, arc: .53, damage: 20 },
  spear: { name: 'spear', windup: .76, duration: 1.36, reach: 3.3, arc: .82, damage: 16 },
  bow: { name: 'bow', windup: 1.04, duration: 1.67, reach: 15, arc: .992, damage: 11 }
};

export function attackSeries(weapon) {
  const { windup, duration } = weapon;
  const recovery = duration - windup;
  return [
    { ...weapon, step: 0 },
    { ...weapon, step: 1, windup: windup * .84, duration: windup * .84 + recovery },
    { ...weapon, step: 2, windup: windup * 1.12, duration: windup * 1.12 + recovery * 1.16 }
  ];
}

export function startSwing(actor, step = 0) {
  actor.attack = actor.attacks[step];
  actor.swing = 0;
}

export function queueSwing(actor) {
  if (actor.attack.step + actor.queued + 1 >= actor.attacks.length) return false;
  actor.queued++;
  return true;
}

export function canLinkSwing(actor) {
  return actor.queued > 0 && actor.swing >= actor.attack.windup + COMBO_LINK;
}

export function linkSwing(actor) {
  actor.queued--;
  startSwing(actor, actor.attack.step + 1);
}

export function cancelSwing(actor) {
  actor.swing = actor.attack.duration;
  actor.queued = 0;
}

export function isStaggered(actor, elapsed) {
  return elapsed - actor.hitAt < HIT_STAGGER;
}

export function applyHit(actor, damage, elapsed) {
  actor.health = Math.max(0, actor.health - damage);
  actor.hitAt = elapsed;
  actor.blocking = false;
  cancelSwing(actor);
}

export function chooseLockTarget(guards, position, project, visible) {
  let target = null;
  let best = Infinity;
  for (const guard of guards) {
    if (guard.health <= 0) continue;
    const gap = Math.hypot(guard.position.x - position.x, guard.position.z - position.z);
    if (gap > LOCK_RANGE || Math.abs(guard.position.y - position.y) > 5) continue;
    const point = project(guard.position);
    if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1) continue;
    const rank = Math.hypot(point.x, point.y) + gap * .018;
    if (rank >= best || !visible(guard)) continue;
    best = rank;
    target = guard;
  }
  return target;
}

export function spendStamina(player, cost) {
  if (player.stamina < cost) return false;
  player.stamina -= cost;
  return true;
}

export function recoverStamina(player, dt) {
  if (player.swing < player.attack.duration || player.blocking || player.dash > 0) return;
  player.stamina = Math.min(MAX_STAMINA, player.stamina + STAMINA_RECOVERY * dt);
}

export function isDodgeWindow(guard) {
  const untilImpact = guard.attack.windup - guard.swing;
  return guard.health > 0 && untilImpact > 0 && untilImpact <= PERFECT_DODGE_WINDOW;
}

export function beginDodge(player, guards, inStrike) {
  if (player.dash > 0) return 'active';
  const perfect = guards.some(guard => isDodgeWindow(guard) && inStrike(guard));
  if (!perfect && !spendStamina(player, DODGE_COST)) return 'exhausted';
  player.dash = DODGE_DURATION;
  cancelSwing(player);
  player.blocking = false;
  return perfect ? 'perfect' : 'dash';
}

export function faces(actor, target, minDot) {
  const dx = target.x - actor.position.x;
  const dz = target.z - actor.position.z;
  return dx * Math.sin(actor.yaw) + dz * Math.cos(actor.yaw) >= Math.hypot(dx, dz) * minDot;
}

export function inReach(actor, target, reach, height = 1.5) {
  return Math.abs(target.y - actor.position.y) < height &&
    Math.hypot(target.x - actor.position.x, target.z - actor.position.z) <= reach;
}

export function advanceSwing(actor, swing, dt) {
  const previous = actor.swing;
  actor.swing = Math.min(swing.duration, previous + dt);
  return previous < swing.windup && actor.swing >= swing.windup;
}

export function receiveHit(player, attacker, elapsed) {
  if (player.dash > 0 || player.invulnerable > 0 || player.health <= 0) return 'miss';
  if (player.blocking && faces(player, attacker.position, .25)) return 'blocked';
  applyHit(player, attacker.attack.damage, elapsed);
  player.invulnerable = .32;
  return player.health > 0 ? 'hit' : 'dead';
}

export function createScore() {
  return { soldiers: 0, chests: 0, collected: new Set() };
}

export function collectGold(score, loot) {
  if (score.collected.has(loot.id)) return false;
  score.collected.add(loot.id);
  score[loot.source] += loot.gold;
  return true;
}

export function totalGold(score) {
  return score.soldiers + score.chests;
}
