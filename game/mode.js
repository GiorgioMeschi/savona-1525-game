import { advanceSwing, beginDodge, chooseLockTarget, collectGold, createScore, DODGE_COST, faces,
  GUARD_HEALTH, GUARD_SWING, inReach, isDodgeWindow, LOCK_RANGE, MAX_HEALTH, MAX_STAMINA,
  receiveHit, recoverStamina, spendStamina,
  totalGold, WEAPONS } from './combat.js';
import { copy } from './copy.js';
import { loadCharacters } from './characters.js';
import { makeModels } from './models.js';
import { CHESTS, GUARDS, HARBOR, makeTerrain, PRIAMAR } from './world.js';

const weaponKeys = ['Digit1', 'Digit2', 'Digit3', 'Digit4'];
const controls = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'KeyE', 'Escape', ...weaponKeys]);
const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
const angleTo = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);
const distance = (from, to) => Math.hypot(to.x - from.x, to.z - from.z);
const canHit = (terrain, attacker, target, attack) =>
  inReach(attacker, target.position, attack.reach) &&
  faces(attacker, target.position, attack.arc) &&
  !terrain.trace(attacker.position, target.position, 1.05, 1.05);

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
  const prompt = get('prompt');
  const notice = get('notice');
  const keys = new Set();
  const pivot = new Vector();
  const eye = new Vector();
  const previous = new Vector();
  const aim = new Vector();
  const extractPoint = new Vector(...HARBOR);
  const hillPoint = new Vector(...PRIAMAR);
  let language = 'en';
  let phase = 'idle';
  let models, group, player, score, guards, items;
  let yaw = 0, pitch = .29, elapsed = 0;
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

  function createUnit(isPlayer, at, heading) {
    const model = models.actor(group, isPlayer);
    const position = terrain.place(model.root.position, at);
    return {
      model, position, yaw: heading, speed: 0, dash: 0, blocking: false,
      swing: isPlayer ? WEAPONS[0].duration : GUARD_SWING.duration,
      health: isPlayer ? MAX_HEALTH : GUARD_HEALTH, hitAt: -Infinity, diedAt: Infinity,
    };
  }

  function createRun() {
    group = new Group();
    group.name = 'Savona game';
    score = createScore();
    elapsed = 0;
    lockedGuard = null;
    hiddenFor = 0;
    yaw = -Math.PI / 2;
    pitch = .29;
    player = Object.assign(createUnit(true, HARBOR, yaw), {
      invulnerable: 0, dashX: 0, dashZ: 0,
      stamina: MAX_STAMINA, weapon: 0, ownedWeapons: new Set([0])
    });
    terrain.place(models.dock(group).position, HARBOR);
    guards = GUARDS.map(({ route, gold }, index) => {
      const waypoints = route.map(point => terrain.place(new Vector(), point));
      const guard = createUnit(false, route[0], angleTo(waypoints[0], waypoints[1]));
      return Object.assign(guard, {
        waypoints, waypoint: 1, gold, index, spottedFor: 0, checkIn: index * .021,
        lastSeen: new Vector(), sidestep: index % 2 ? 1 : -1, blockedFor: 0, hitFlashUntil: 0
      });
    });
    items = CHESTS.map(({ at, gold, weapon }, index) => {
      const chest = models.chest(group);
      terrain.place(chest.root.position, at);
      chest.root.rotation.y = Math.PI / 8;
      return { ...chest, id: 'chest-' + index, source: 'chests', gold, weapon };
    });
    player.dodgePulse = models.dodgePulse(group);
    player.dodgeFlashAt = -1;
    scene.add(group);
    models.animate(player, elapsed, 0, WEAPONS[0]);
    for (const guard of guards) models.animate(guard, elapsed, 0, GUARD_SWING);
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
      const [, characters] = await Promise.all([prepare(), models ? null : loadCharacters(three.Loader)]);
      models ??= makeModels(three, characters);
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
    group = player = guards = items = score = null;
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
      nearby = { action: item.lid ? 'chest' : 'loot', item };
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
      if (item.weapon) {
        const slot = WEAPONS.findIndex(weapon => weapon.name === item.weapon);
        player.ownedWeapons.add(slot);
        equip(slot);
        showMessage('weaponFound', item.gold, `${slot + 1} · ${t(item.weapon)}`);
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

  function updateCamera() {
    pivot.copy(player.position);
    pivot.y += 1.38;
    const back = 5.15 * Math.cos(pitch);
    eye.set(pivot.x - back * Math.sin(yaw), pivot.y + 5.15 * Math.sin(pitch),
      pivot.z - back * Math.cos(yaw));
    const obstacle = terrain.trace(pivot, eye);
    if (obstacle) eye.lerp(pivot, clamp(1 - (obstacle.distance - .21) / 5.15, 0, .97));
    camera.position.copy(eye);
    if (lockedGuard) {
      aim.copy(lockedGuard.position);
      aim.y += 1.28;
      const gap = aim.distanceTo(pivot);
      camera.lookAt(aim.lerp(pivot, 1 - Math.min(.38, 3 / Math.max(gap, 1))));
    } else camera.lookAt(pivot);
    player.model.root.visible = camera.position.distanceTo(pivot) > .75;
  }

  function updateHighlights() {
    for (const guard of guards) {
      const engaged = (guard.spottedFor > 0 || guard.swing < GUARD_SWING.duration) &&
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
    if (!player.ownedWeapons.has(slot) || player.swing < WEAPONS[player.weapon].duration || player.dash > 0) return;
    player.weapon = slot;
    player.swing = WEAPONS[slot].duration;
    models.equip(player.model, WEAPONS[slot].name);
  }

  function attack() {
    const weapon = WEAPONS[player.weapon];
    if (player.swing < weapon.duration || player.dash > 0 || rightHeld) return;
    if (!spendStamina(player, weapon.cost)) {
      showMessage('exhausted');
      return;
    }
    player.yaw = attackHeading();
    player.swing = 0;
  }

  function dash() {
    const dodge = beginDodge(player, guards, guard => canHit(terrain, guard, player, GUARD_SWING));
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

  function updatePlayer(dt) {
    player.invulnerable = Math.max(0, player.invulnerable - dt);
    const dashing = player.dash > 0;
    const weapon = WEAPONS[player.weapon];
    const swinging = player.swing < weapon.duration;
    player.blocking = rightHeld && !swinging && !dashing;
    recoverStamina(player, dt);
    const direction = dashing ? { x: player.dashX, z: player.dashZ } : movement();
    const speed = dashing ? 12 : player.blocking ? 2.05 : swinging ? 2.6 : 5.4;
    const avoid = guards.find(guard => guard.health > 0 && inReach(player, guard.position, 1.45));
    player.speed = moveUnit(player, direction.x * speed * dt, direction.z * speed * dt,
      avoid?.position) ? speed : 0;
    if (player.blocking || (lockedGuard && !dashing)) player.yaw = attackHeading();
    else if (!swinging && (direction.x || direction.z)) player.yaw = Math.atan2(direction.x, direction.z);
    if (advanceSwing(player, weapon, dt)) {
      const hittable = unit => unit.health > 0 && canHit(terrain, player, unit, weapon);
      const guard = lockedGuard && hittable(lockedGuard) ? lockedGuard :
        guards.filter(hittable).sort((a, b) => distance(a.position, player.position) - distance(b.position, player.position))[0];
      if (guard) {
        guard.health = Math.max(0, guard.health - weapon.damage);
        guard.hitAt = elapsed;
        guard.hitFlashUntil = elapsed + .14;
        guard.spottedFor = 3.2;
        guard.lastSeen.copy(player.position);
        if (guard.health === 0) {
          if (guard === lockedGuard) lockedGuard = null;
          guard.diedAt = elapsed;
          const root = models.coins(group);
          root.position.copy(guard.position);
          items.push({ id: 'soldier-' + guard.index, source: 'soldiers', gold: guard.gold, root });
        }
      }
    }
    models.animate(player, elapsed, dt, weapon);
  }

  function updateGuard(guard, dt) {
    if (guard.health === 0) {
      if (!guard.deathComplete) guard.deathComplete = models.animate(guard, elapsed, dt, GUARD_SWING);
      return;
    }
    const gap = distance(guard.position, player.position);
    if (gap > 62) return;
    guard.speed = 0;
    const swinging = guard.swing < GUARD_SWING.duration;
    if (swinging) {
      if (advanceSwing(guard, GUARD_SWING, dt) && canHit(terrain, guard, player, GUARD_SWING)) {
        const hit = receiveHit(player, guard);
        if (hit === 'hit' || hit === 'dead') player.hitAt = elapsed;
        if (hit === 'hit' || hit === 'blocked') showMessage(hit);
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
      if (chasing && inReach(guard, player.position, 1.65) &&
        !terrain.trace(guard.position, player.position, 1.05, 1.05)) {
        guard.yaw = angleTo(guard.position, player.position);
        guard.swing = 0;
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
    models.animate(guard, elapsed, dt, GUARD_SWING, guard.swing < GUARD_SWING.windup,
      isDodgeWindow(guard));
  }

  function update(dt) {
    if (phase !== 'running' && phase !== 'dying') return;
    dt = Math.min(dt, .05);
    elapsed += dt;
    if (phase === 'dying') {
      if (models.animate(player, elapsed, dt, WEAPONS[player.weapon])) finish('dead');
      return;
    }
    messageTime -= dt;
    updateLock(dt);
    updatePlayer(dt);
    for (const guard of guards) {
      updateGuard(guard, dt);
      if (!player.health) break;
    }
    player.dash = Math.max(0, player.dash - dt);
    updateCamera();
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
      models.animate(player, elapsed, dt, WEAPONS[player.weapon]);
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
