import { advanceSwing, applyHit, attackSeries, beginDodge, canLinkSwing, chooseLockTarget, collectGold, createScore, DODGE_COST, faces,
  GUARD_HEALTH, GUARD_WEAPONS, inReach, isDodgeWindow, LOCK_RANGE, MAX_HEALTH, MAX_STAMINA,
  isStaggered, linkSwing, queueSwing, receiveHit, recoverStamina, spendStamina, startSwing,
  totalGold, WEAPONS } from './combat.js';
import { copy } from './copy.js';
import { loadCharacters } from './characters.js';
import { loadGear, makeModels } from './models.js';
import { CHESTS, GUARDS, HARBOR, makeTerrain, PRIAMAR } from './world.js';

const weaponKeys = ['Digit1', 'Digit2', 'Digit3', 'Digit4'];
const controls = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'KeyE', 'Escape', ...weaponKeys]);
const ARROW_HEIGHT = 1.25;
const DAMAGE_FLASH_HOLD = .14;
const DAMAGE_FLASH_FADE = .46;
const DAMAGE_FLASH_BUFFER = .48;
const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
const angleTo = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);
const distance = (from, to) => Math.hypot(to.x - from.x, to.z - from.z);
const withinWeaponRange = (attacker, target, attack) =>
  inReach(attacker, target.position, attack.reach, attack.name === 'bow' ? 4 : 1.5);
const clearAttackPath = (terrain, attacker, target, attack) => {
  const height = attack.name === 'bow' ? ARROW_HEIGHT : 1.05;
  return !terrain.trace(attacker.position, target.position, height, height);
};
const canHit = (terrain, attacker, target, attack) =>
  withinWeaponRange(attacker, target, attack) && faces(attacker, target.position, attack.arc) &&
  clearAttackPath(terrain, attacker, target, attack);

export function mountGame({ three, camera, canvas, scene, prepare, enter, leave, raycast, onLanguage }) {
  const { Group, Vector } = three;
  const terrain = makeTerrain(Vector, raycast);
  const ui = document.querySelector('#game-ui');
  const play = document.querySelector('#game-play');
  const get = id => ui.querySelector('#game-' + id);
  const resume = get('resume');
  const restart = get('restart');
  const exit = get('exit');
  const panel = get('panel');
  const reticle = get('aim');
  const damageFlash = get('damage');
  const prompt = get('prompt');
  const notice = get('notice');
  const keys = new Set();
  const pivot = new Vector();
  const follow = new Vector();
  const lockOffset = new Vector();
  const nextOffset = new Vector();
  const eye = new Vector();
  const previous = new Vector();
  const aim = new Vector();
  const extractPoint = new Vector(...HARBOR);
  const hillPoint = new Vector(...PRIAMAR);
  let language = 'en';
  let phase = 'idle';
  let models, group, player, score, guards, items, arrows;
  let yaw = 0, pitch = .29, elapsed = 0;
  let cameraReach = 1;
  let rightHeld = false, didLock = false;
  let message = '', messageTime = 0, outcome = '';
  let nearby = null;
  let lockedGuard = null, hiddenFor = 0;
  let savedView;
  const t = key => copy[language][key];

  function showMessage(key, gold = '', weapon = '') {
    message = t(key).replace('{gold}', gold).replace('{weapon}', weapon);
    messageTime = 1.65;
  }

  function setText(element, value) {
    if (element.textContent !== String(value)) element.textContent = value;
  }

  function updateDestination(id, point) {
    const element = get(id);
    const rotation = (yaw - angleTo(player.position, point)) * 180 / Math.PI;
    element.firstElementChild.style.transform = `rotate(${Math.round(rotation)}deg)`;
    setText(element.lastElementChild, `${t(id)} · ${Math.round(distance(player.position, point))} m`);
  }

  function updateHud() {
    if (get('meter').value !== player.health) get('meter').value = player.health;
    setText(get('hp'), `${player.health} / ${MAX_HEALTH}`);
    setText(get('gold'), totalGold(score));
    const stamina = Math.floor(player.stamina);
    if (get('stamina-meter').value !== stamina) get('stamina-meter').value = stamina;
    setText(get('stamina'), `${stamina} / ${MAX_STAMINA}`);
    setText(get('weapon'), `${player.weapon + 1} · ${t(WEAPONS[player.weapon].name)}`);
    const dashState = player.dash > 0 ? 'dodging' :
      player.stamina < DODGE_COST ? 'timedDodgeOnly' : 'dashReady';
    setText(get('dash'), t(dashState));
    setText(prompt, nearby ? t(nearby.action) : '');
    setText(notice, messageTime > 0 ? message : '');
    updateDestination('harbor', extractPoint);
    updateDestination('hill', hillPoint);
  }

  function updatePanel() {
    panel.hidden = phase === 'running' || phase === 'dying' || phase === 'idle';
    if (phase !== 'running') reticle.hidden = true;
    if (phase !== 'running' && phase !== 'dying') damageFlash.hidden = true;
    const result = phase === 'result';
    get('breakdown').hidden = !result;
    resume.hidden = phase !== 'paused';
    restart.hidden = !result;
    exit.hidden = phase === 'loading';
    const title = phase === 'loading' ? 'loading' : phase === 'error' ? 'error' : result ? outcome : 'paused';
    setText(get('title'), t(title));
    if (result) {
      setText(get('soldiers'), score.soldiers);
      setText(get('chests'), score.chests);
      setText(get('total'), totalGold(score));
    }
  }

  onLanguage(lang => {
    language = lang === 'it' ? 'it' : 'en';
    play.textContent = t('play');
    ui.querySelectorAll('[data-game-copy]').forEach(element => {
      element.textContent = t(element.dataset.gameCopy);
    });
    get('meter').setAttribute('aria-label', t('health'));
    get('stamina-meter').setAttribute('aria-label', t('stamina'));
    updatePanel();
  });

  function createUnit(isPlayer, at, heading, attack) {
    const model = models.actor(group, isPlayer, attack.name);
    const position = terrain.place(model.root.position, at);
    const attacks = attackSeries(attack);
    return {
      model, position, yaw: heading, speed: 0, dash: 0, blocking: false,
      attacks, attack: attacks[0], swing: attacks[0].duration, queued: 0,
      health: isPlayer ? MAX_HEALTH : GUARD_HEALTH, hitAt: -Infinity, diedAt: Infinity,
    };
  }

  function createRun() {
    group = new Group();
    group.name = 'Savona game';
    score = createScore();
    arrows = [];
    elapsed = 0;
    lockedGuard = null;
    hiddenFor = 0;
    yaw = -Math.PI / 2;
    pitch = .29;
    player = Object.assign(createUnit(true, HARBOR, yaw, WEAPONS[0]), {
      invulnerable: 0, dashX: 0, dashZ: 0,
      stamina: MAX_STAMINA, weapon: 0, ownedWeapons: new Set([0]), blockHitAt: -Infinity, damageFlashAt: -Infinity
    });
    damageFlash.hidden = true;
    terrain.place(models.dock(group).position, HARBOR);
    guards = GUARDS.map(({ route, gold, weapon = 'sword' }, index) => {
      const waypoints = route.map(point => terrain.place(new Vector(), point));
      const attack = GUARD_WEAPONS[weapon];
      const guard = createUnit(false, route[0], angleTo(waypoints[0], waypoints[1]), attack);
      return Object.assign(guard, {
        waypoints, waypoint: 1, gold, index, spottedFor: 0, checkIn: index * .021,
        lastSeen: new Vector(), sidestep: index % 2 ? 1 : -1, blockedFor: 0, hitFlashUntil: 0
      });
    });
    items = CHESTS.map(({ at, gold, weapon }, index) => {
      const chest = models.chest(group);
      terrain.place(chest.root.position, at);
      chest.root.rotation.y = Math.PI / 8;
      return { ...chest, id: 'chest-' + index, source: 'chests', gold,
        slot: WEAPONS.findIndex(attack => attack.name === weapon) };
    });
    player.dodgePulse = models.dodgePulse(group);
    player.dodgeFlashAt = -1;
    scene.add(group);
    models.animate(player, elapsed, 0, player.attack);
    for (const guard of guards) models.animate(guard, elapsed, 0, guard.attack);
    findInteraction();
    showMessage('goal');
    messageTime = 5;
    updateCamera();
    updateHighlights();
    updateHud();
  }

  function requestMouse() {
    canvas.focus({ preventScroll: true });
    // The canvas also accepts mouse look when pointer lock is unavailable.
    try { canvas.requestPointerLock?.()?.catch(() => {}); } catch {}
  }

  function releaseMouse() {
    didLock = false;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  }

  function clearInput() {
    keys.clear();
    rightHeld = false;
  }

  async function start() {
    if (phase !== 'idle' || play.disabled) return;
    phase = 'loading';
    savedView = enter();
    document.body.classList.add('ingame');
    ui.hidden = false;
    get('hud').hidden = true;
    get('bottom').hidden = true;
    updatePanel();
    requestMouse();
    try {
      const [, characters, gear] = await Promise.all([
        prepare(), models ? null : loadCharacters(three.Loader), models ? null : loadGear(three.Loader)
      ]);
      models ??= makeModels(three, characters, gear);
      createRun();
      phase = 'running';
      get('hud').hidden = false;
      get('bottom').hidden = false;
      updatePanel();
      if (document.hidden || !document.hasFocus()) pause();
    } catch (error) {
      console.error(error);
      phase = 'error';
      releaseMouse();
      updatePanel();
      exit.focus();
    }
  }

  function pause() {
    if (phase !== 'running') return;
    phase = 'paused';
    clearInput();
    releaseMouse();
    updatePanel();
    resume.focus();
  }

  function continueRun() {
    if (phase !== 'paused') return;
    phase = 'running';
    updatePanel();
    requestMouse();
  }

  function finish(reason) {
    phase = 'result';
    outcome = reason;
    clearInput();
    releaseMouse();
    updatePanel();
    restart.focus();
  }

  function leaveGame() {
    phase = 'idle';
    clearInput();
    releaseMouse();
    if (group) scene.remove(group);
    group = player = guards = items = arrows = score = null;
    lockedGuard = null;
    ui.hidden = true;
    document.body.classList.remove('ingame');
    leave(savedView);
    play.focus();
  }

  function findInteraction() {
    nearby = null;
    let best = 2.45;
    for (const item of items) {
      const position = item.root.position;
      const range = distance(player.position, position);
      if (range > best || score.collected.has(item.id) || !inReach(player, position, best) ||
        terrain.trace(player.position, position, .85, .3)) continue;
      best = range;
      const newWeapon = item.slot >= 0 && !player.ownedWeapons.has(item.slot);
      nearby = { action: item.lid ? 'chest' : newWeapon ? 'lootWeapon' : 'loot', item };
    }
    if (!nearby && inReach(player, extractPoint, 2.7)) {
      nearby = { action: totalGold(score) > 0 ? 'extract' : 'needGold' };
    }
  }

  function interact() {
    if (!nearby) return;
    if (nearby.action === 'extract') {
      finish('escaped');
    } else if (nearby.item && collectGold(score, nearby.item)) {
      const item = nearby.item;
      if (item.lid) {
        item.lid.rotation.x = -1.02;
        models.highlightChest(item, Infinity, elapsed, camera);
      } else item.root.removeFromParent();
      const { slot } = item;
      if (slot >= 0 && !player.ownedWeapons.has(slot)) {
        player.ownedWeapons.add(slot);
        equip(slot);
        showMessage('weaponFound', item.gold, `${slot + 1} · ${t(WEAPONS[slot].name)}`);
      } else {
        showMessage('collected', item.gold);
      }
      findInteraction();
      updateHud();
    }
  }

  function canSeeGuard(guard) {
    return !terrain.trace(player.position, guard.position, 1.42, 1.45);
  }

  function toggleLock() {
    if (lockedGuard) {
      lockedGuard = null;
      return;
    }
    camera.updateMatrixWorld();
    lockedGuard = chooseLockTarget(guards, player.position, position =>
      aim.set(position.x, position.y + 1.25, position.z).project(camera), canSeeGuard);
    hiddenFor = 0;
    if (!lockedGuard) showMessage('noTarget');
  }

  function updateLock(dt) {
    if (!lockedGuard) return;
    if (!lockedGuard.health || distance(player.position, lockedGuard.position) > LOCK_RANGE + 4 ||
      Math.abs(player.position.y - lockedGuard.position.y) > 5) {
      lockedGuard = null;
      return;
    }
    hiddenFor = canSeeGuard(lockedGuard) ? 0 : hiddenFor + dt;
    if (hiddenFor >= .7) {
      lockedGuard = null;
      return;
    }
    const turn = angleTo(player.position, lockedGuard.position) - yaw;
    yaw += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * 10);
  }

  function attackHeading() {
    return lockedGuard ? angleTo(player.position, lockedGuard.position) : yaw;
  }

  function updateCamera(dt = 0) {
    pivot.copy(player.position);
    pivot.y += 1.38;
    const reset = !dt || follow.distanceToSquared(pivot) > 25;
    if (reset) follow.copy(pivot);
    else follow.lerp(pivot, -Math.expm1(-19 * dt));
    const back = 5.15 * Math.cos(pitch);
    eye.set(follow.x - back * Math.sin(yaw), follow.y + 5.15 * Math.sin(pitch),
      follow.z - back * Math.cos(yaw));
    const obstacle = terrain.trace(pivot, eye);
    const reach = obstacle ? clamp((obstacle.distance - .21) / pivot.distanceTo(eye), .03, 1) : 1;
    // Move in immediately to avoid walls, then ease back when the path clears.
    if (reset || reach < cameraReach) cameraReach = reach;
    else cameraReach += (reach - cameraReach) * -Math.expm1(-9 * dt);
    eye.lerp(pivot, 1 - cameraReach);
    camera.position.copy(eye);
    nextOffset.set(0, 0, 0);
    if (lockedGuard) {
      nextOffset.copy(lockedGuard.position);
      nextOffset.y += 1.28;
      nextOffset.sub(pivot).multiplyScalar(Math.min(.38, 3 / Math.max(nextOffset.length(), 1)));
    }
    if (reset) lockOffset.copy(nextOffset);
    else lockOffset.lerp(nextOffset, -Math.expm1(-13 * dt));
    camera.lookAt(aim.copy(follow).add(lockOffset));
    player.model.root.visible = camera.position.distanceTo(pivot) > .75;
    const weapon = WEAPONS[player.weapon];
    reticle.hidden = weapon.name !== 'bow' || !!lockedGuard || player.health <= 0;
    if (!reticle.hidden) {
      const range = weapon.reach * .6;
      camera.updateMatrixWorld();
      aim.set(player.position.x + Math.sin(yaw) * range, player.position.y + ARROW_HEIGHT,
        player.position.z + Math.cos(yaw) * range).project(camera);
      reticle.style.left = `${(1 + aim.x) * 50}%`;
      reticle.style.top = `${(1 - aim.y) * 50}%`;
    }
  }

  function updateHighlights() {
    for (const guard of guards) {
      const engaged = (guard.spottedFor > 0 || guard.swing < guard.attack.duration) &&
        distance(player.position, guard.position) < LOCK_RANGE + 4;
      models.showGuardStatus(guard, elapsed, engaged, guard === lockedGuard, camera);
    }
    for (const item of items) {
      if (item.lid && !score.collected.has(item.id)) {
        const range = player.position.distanceTo(item.root.position);
        models.highlightChest(item, range, elapsed, camera);
      }
    }
    models.animateDodgePulse(player.dodgePulse, elapsed - player.dodgeFlashAt);
  }

  function moveUnit(unit, dx, dz, avoid, radius = .32) {
    previous.copy(unit.position);
    if (!terrain.move(unit.position, dx, dz, radius)) return false;
    if (avoid && Math.abs(unit.position.y - avoid.y) < 1.3 &&
      distance(unit.position, avoid) < .69 && distance(unit.position, avoid) < distance(previous, avoid)) {
      unit.position.copy(previous);
      return false;
    }
    return true;
  }

  function equip(slot) {
    if (slot === player.weapon || !player.ownedWeapons.has(slot) ||
      player.swing < player.attack.duration || player.dash > 0 || isStaggered(player, elapsed)) return;
    player.weapon = slot;
    player.attacks = attackSeries(WEAPONS[slot]);
    player.attack = player.attacks[0];
    player.swing = player.attack.duration;
    player.queued = 0;
    models.equip(player.model, player.attack.name);
  }

  function beginPlayerSwing(link = false) {
    if (!spendStamina(player, player.attack.cost)) {
      showMessage('exhausted');
      player.queued = 0;
      return;
    }
    player.yaw = attackHeading();
    if (link) linkSwing(player);
    else startSwing(player);
  }

  function attack() {
    if (player.dash > 0 || isStaggered(player, elapsed) || (rightHeld && player.attack.name !== 'bow')) return;
    if (player.swing < player.attack.duration) queueSwing(player);
    else beginPlayerSwing();
  }

  function dash() {
    if (isStaggered(player, elapsed)) return;
    const dodge = beginDodge(player, guards, guard => canHit(terrain, guard, player, guard.attack));
    if (dodge === 'active') return;
    if (dodge === 'exhausted') {
      showMessage('exhausted');
      return;
    }
    if (dodge === 'perfect') {
      player.dodgeFlashAt = elapsed;
      player.dodgePulse.position.copy(player.position);
      player.dodgePulse.position.y += .08;
      models.animateDodgePulse(player.dodgePulse, 0);
      showMessage('perfectDodge');
    }
    let direction = movement();
    if (!direction.x && !direction.z) {
      const heading = attackHeading();
      direction = { x: Math.sin(heading), z: Math.cos(heading) };
    }
    player.dashX = direction.x;
    player.dashZ = direction.z;
    player.yaw = Math.atan2(direction.x, direction.z);
  }

  function movement() {
    const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
    const right = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    const length = Math.hypot(forward, right) || 1;
    const heading = attackHeading();
    return {
      x: (Math.sin(heading) * forward - Math.cos(heading) * right) / length,
      z: (Math.cos(heading) * forward + Math.sin(heading) * right) / length
    };
  }

  // Damage is evaluated at release. The arrow shows the shot's path afterwards.
  function showArrow(attacker, attack, target) {
    const start = attacker.position.clone();
    start.y += ARROW_HEIGHT;
    const end = target ? target.position.clone() : start.clone();
    if (target) {
      end.y += ARROW_HEIGHT;
    } else {
      end.x += Math.sin(attacker.yaw) * attack.reach;
      end.z += Math.cos(attacker.yaw) * attack.reach;
    }
    const wall = terrain.trace(start, end);
    if (wall) end.copy(wall.point);
    const length = start.distanceTo(end);
    if (length < .25) return;
    const arrow = models.arrow(group);
    arrow.position.copy(start);
    arrow.lookAt(end);
    arrows.push({ arrow, start, end, time: elapsed, duration: Math.max(.07, length / 75) });
  }

  function updateArrows() {
    for (let index = arrows.length - 1; index >= 0; index--) {
      const { arrow, start, end, time, duration } = arrows[index];
      const progress = (elapsed - time) / duration;
      if (progress >= 1) {
        arrow.removeFromParent();
        arrows.splice(index, 1);
      } else {
        arrow.position.lerpVectors(start, end, progress);
      }
    }
  }

  function updateDamageFlash() {
    const remaining = 1 - clamp((elapsed - player.damageFlashAt - DAMAGE_FLASH_HOLD) / DAMAGE_FLASH_FADE, 0, 1);
    damageFlash.hidden = remaining <= 0;
    if (remaining > 0) damageFlash.style.opacity = .68 * remaining ** 2;
  }

  function updatePlayer(dt) {
    player.invulnerable = Math.max(0, player.invulnerable - dt);
    const dashing = player.dash > 0;
    const weapon = player.attack;
    if (isStaggered(player, elapsed)) {
      player.speed = 0;
      recoverStamina(player, dt);
      models.animate(player, elapsed, dt, weapon);
      return;
    }
    const swinging = player.swing < weapon.duration;
    const usingBow = weapon.name === 'bow';
    player.blocking = rightHeld && !usingBow && !swinging && !dashing;
    recoverStamina(player, dt);
    const direction = dashing ? { x: player.dashX, z: player.dashZ } : movement();
    const speed = dashing ? 12 : player.blocking || (swinging && usingBow) ? 2.05 : swinging ? 2.6 : 5.4;
    const avoid = guards.find(guard => guard.health > 0 && inReach(player, guard.position, 1.45));
    player.speed = moveUnit(player, direction.x * speed * dt, direction.z * speed * dt,
      avoid?.position) ? speed : 0;
    if (player.blocking || (!dashing && (lockedGuard || (swinging && usingBow)))) player.yaw = attackHeading();
    else if (!swinging && (direction.x || direction.z)) player.yaw = Math.atan2(direction.x, direction.z);
    if (advanceSwing(player, weapon, dt)) {
      const hittable = unit => unit.health > 0 && canHit(terrain, player, unit, weapon);
      const guard = lockedGuard && hittable(lockedGuard) ? lockedGuard :
        guards.filter(hittable).sort((a, b) => distance(a.position, player.position) - distance(b.position, player.position))[0];
      if (usingBow) showArrow(player, weapon, guard);
      if (guard) {
        applyHit(guard, weapon.damage, elapsed);
        guard.hitFlashUntil = elapsed + .14;
        guard.spottedFor = 3.2;
        guard.lastSeen.copy(player.position);
        if (guard.health === 0) {
          if (guard === lockedGuard) lockedGuard = null;
          guard.diedAt = elapsed;
          guard.model.weapon.visible = false;
          const root = models.guardLoot(group, guard.attack.name);
          root.position.copy(guard.position);
          items.push({ id: 'soldier-' + guard.index, source: 'soldiers', gold: guard.gold, root,
            slot: WEAPONS.findIndex(attack => attack.name === guard.attack.name) });
        }
      }
    }
    if (canLinkSwing(player)) {
      if (rightHeld && !usingBow) player.queued = 0;
      else beginPlayerSwing(true);
    }
    models.animate(player, elapsed, dt, player.attack);
  }

  function updateGuard(guard, dt) {
    const { attack } = guard;
    if (guard.health === 0) {
      if (!guard.deathComplete) guard.deathComplete = models.animate(guard, elapsed, dt, attack);
      return;
    }
    const gap = distance(guard.position, player.position);
    if (gap > 62) return;
    guard.speed = 0;
    if (isStaggered(guard, elapsed)) {
      models.animate(guard, elapsed, dt, attack);
      return;
    }
    const swinging = guard.swing < attack.duration;
    if (swinging) {
      if (advanceSwing(guard, attack, dt)) {
        const hittable = canHit(terrain, guard, player, attack);
        if (attack.name === 'bow') showArrow(guard, attack, hittable ? player : null);
        if (hittable) {
          const hit = receiveHit(player, guard, elapsed);
          if ((hit === 'hit' || hit === 'dead') && elapsed - player.damageFlashAt >= DAMAGE_FLASH_BUFFER) {
            player.damageFlashAt = elapsed;
          }
          if (hit === 'blocked') player.blockHitAt = elapsed;
          if (hit === 'hit' || hit === 'blocked') showMessage(hit);
        }
      }
      if (canLinkSwing(guard)) {
        if (withinWeaponRange(guard, player, attack) && clearAttackPath(terrain, guard, player, attack)) {
          guard.yaw = angleTo(guard.position, player.position);
          linkSwing(guard);
        } else guard.queued = 0;
      }
    } else {
      const home = guard.waypoints[0];
      guard.spottedFor = Math.max(0, guard.spottedFor - dt);
      guard.checkIn -= dt;
      if (guard.checkIn <= 0) {
        guard.checkIn = .19;
        if (distance(guard.position, home) > 42) {
          guard.spottedFor = 0;
        } else if (gap < 22 && Math.abs(guard.position.y - player.position.y) < 4 &&
          (guard.spottedFor > 0 || gap < 5 || faces(guard, player.position, .34)) &&
          !terrain.trace(guard.position, player.position, 1.52, 1.33)) {
          guard.lastSeen.copy(player.position);
          guard.spottedFor = 3.2;
        }
      }
      const chasing = guard.spottedFor > 0;
      const target = chasing ? guard.lastSeen : guard.waypoints[guard.waypoint];
      if (chasing && gap <= attack.reach - .25 &&
        withinWeaponRange(guard, player, attack) && clearAttackPath(terrain, guard, player, attack)) {
        guard.yaw = angleTo(guard.position, player.position);
        guard.queued = Math.floor(Math.random() * guard.attacks.length);
        startSwing(guard);
      } else if (distance(guard.position, target) < .55) {
        if (!chasing) guard.waypoint = (guard.waypoint + 1) % guard.waypoints.length;
      } else {
        const heading = angleTo(guard.position, target);
        const speed = chasing ? 3.8 : 1.65;
        const angle = heading + (guard.blockedFor > .12 ? guard.sidestep * 1.1 : 0);
        guard.yaw = heading;
        const moved = moveUnit(guard, Math.sin(angle) * speed * dt,
          Math.cos(angle) * speed * dt, player.position, .27);
        if (moved) guard.speed = speed;
        guard.blockedFor = moved ? Math.max(0, guard.blockedFor - dt) : guard.blockedFor + dt;
        if (guard.blockedFor > .65) {
          guard.sidestep *= -1;
          guard.blockedFor = .13;
        }
      }
    }
    models.animate(guard, elapsed, dt, guard.attack, guard.swing < guard.attack.windup,
      isDodgeWindow(guard));
  }

  function update(dt) {
    if (phase !== 'running' && phase !== 'dying') return;
    dt = Math.min(dt, .05);
    elapsed += dt;
    if (phase === 'dying') {
      updateDamageFlash();
      updateArrows();
      if (models.animate(player, elapsed, dt, player.attack)) finish('dead');
      return;
    }
    messageTime -= dt;
    updateLock(dt);
    updatePlayer(dt);
    for (const guard of guards) {
      updateGuard(guard, dt);
      if (!player.health) break;
    }
    updateDamageFlash();
    updateArrows();
    player.dash = Math.max(0, player.dash - dt);
    updateCamera(dt);
    updateHighlights();
    findInteraction();
    updateHud();
    if (!player.health) {
      phase = 'dying';
      lockedGuard = null;
      clearInput();
      releaseMouse();
      player.model.root.visible = true;
      player.diedAt = elapsed;
      models.animate(player, elapsed, dt, player.attack);
    }
  }

  play.addEventListener('click', start);
  resume.addEventListener('click', continueRun);
  restart.addEventListener('click', () => {
    scene.remove(group);
    createRun();
    phase = 'running';
    updatePanel();
    requestMouse();
  });
  exit.addEventListener('click', leaveGame);
  window.addEventListener('keydown', event => {
    if (phase === 'idle' || !controls.has(event.code)) return;
    if (event.code === 'Space' && phase !== 'running' && event.target instanceof HTMLButtonElement) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (phase === 'running') {
      keys.add(event.code);
      if (!event.repeat) {
        if (event.code === 'Escape') pause();
        if (event.code === 'Space') dash();
        if (event.code === 'KeyE') interact();
        const slot = weaponKeys.indexOf(event.code);
        if (slot !== -1) equip(slot);
      }
    }
  }, true);
  window.addEventListener('keyup', event => keys.delete(event.code));
  window.addEventListener('blur', pause);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement === canvas) didLock = true;
    else if (didLock) {
      didLock = false;
      pause();
    }
  });
  document.addEventListener('mousemove', event => {
    if (phase !== 'running' || lockedGuard || (!didLock && event.target !== canvas)) return;
    yaw -= clamp(event.movementX, -140, 140) * .003;
    pitch = clamp(pitch + clamp(event.movementY, -140, 140) * .0026, -.08, .68);
  });
  canvas.addEventListener('mousedown', event => {
    if (phase !== 'running') return;
    if (event.button === 0) attack();
    if (event.button === 1) {
      event.preventDefault();
      toggleLock();
    }
    if (event.button === 2) rightHeld = true;
  });
  canvas.addEventListener('auxclick', event => {
    if (phase === 'running' && event.button === 1) event.preventDefault();
  });
  window.addEventListener('mouseup', event => { if (event.button === 2) rightHeld = false; });
  canvas.addEventListener('contextmenu', event => { if (phase !== 'idle') event.preventDefault(); });

  return {
    get active() { return phase !== 'idle'; },
    ready() { play.disabled = false; },
    update
  };
}
