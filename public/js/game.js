// Main simulation, 10-car AI, physics, Wi-Fi sync, tutorial, garage, and UI controller.
(function () {
  'use strict';

  const Cfg = window.GameConfig;
  const Tracks = window.RaceTracks;
  const sound = new window.SoundEngine();
  const renderer = new window.RaceRenderer();

  // ---- DOM references ----
  const $ = (id) => document.getElementById(id);
  const canvas = $('game-canvas');
  const ctx = canvas.getContext('2d');

  // ---- Persistent state ----
  const save = Cfg.loadSave();
  sound.setEnabled(save.soundEnabled !== false);

  // ---- Runtime state ----
  let currentTrack = Tracks.getTrack(save.selectedTrack);
  let gameState = 'hub'; // 'hub' | 'countdown' | 'racing' | 'paused' | 'finished'
  let startModalMode = 'bots'; // 'bots' | 'wifi'
  let selectedLaps = save.laps || 3;
  let lastFrameTime = performance.now();
  let animTime = 0;

  let cars = [];
  let skidmarks = [];
  let particles = [];
  let confetti = [];
  let hoverTrack = false;
  let clickRipples = [];

  // Camera state
  const cam = { x: currentTrack.bounds.cx, y: currentTrack.bounds.cy, zoom: 0.5, shake: 0 };

  // Race timers & HUD throttling
  let raceTime = 0;
  let countdownTimer = 0;
  let countdownStage = 0; // 0 none, 1..3 red, 4 GO
  let currentLapStart = 0;
  let bestLapTime = Infinity;
  let lastDisplayedLap = 1;
  let toastTimer = null;
  let lapToastTimer = null;
  let netSyncTimer = 0;
  let showcaseAngle = -0.35;
  let focusUpgradeId = null;

  // Input state (simultaneous touch/mouse + keyboard)
  const input = {
    up: false,
    down: false,
    left: false,
    right: false,
    nitro: false
  };
  const keyInput = { up: false, down: false, left: false, right: false, nitro: false };
  const btnInput = { up: false, down: false, left: false, right: false, nitro: false };

  function syncInput() {
    input.up = keyInput.up || btnInput.up;
    input.down = keyInput.down || btnInput.down;
    input.left = keyInput.left || btnInput.left;
    input.right = keyInput.right || btnInput.right;
    input.nitro = keyInput.nitro || btnInput.nitro;
  }

  // ---- Multiplayer Client ----
  const net = new window.NetworkClient(onNetworkEvent);

  function onNetworkEvent(ev) {
    if (ev.type === 'connection') {
      updateWifiConnectionUI();
    } else if (ev.type === 'welcome' || ev.type === 'rooms') {
      updateWifiConnectionUI();
      renderRoomsList();
    } else if (ev.type === 'room_joined' || ev.type === 'room_update') {
      updateWifiConnectionUI();
      renderWifiRoom();
      if (ev.type === 'room_joined') {
        openModal('modal-wifi');
      }
    } else if (ev.type === 'left_room') {
      renderWifiRoom();
      renderRoomsList();
    } else if (ev.type === 'error') {
      showWifiError(ev.message || 'Ошибка сети');
      showToast(ev.message || 'Ошибка сети');
    } else if (ev.type === 'race_start') {
      closeAllModals();
      const tr = Tracks.getTrack(ev.trackId || save.selectedTrack);
      currentTrack = tr;
      save.selectedTrack = tr.id;
      selectedLaps = ev.laps || 3;
      save.laps = selectedLaps;
      Cfg.persistSave(save);
      renderTrackTabs();
      startRace({ multiplayer: true, assignments: ev.assignments || [], hostId: ev.hostId });
    } else if (ev.type === 'car_state') {
      const target = cars.find((c) => c.netId === ev.id);
      if (target && !target.isPlayer && ev.state) {
        target.netTarget = ev.state;
        target.lastNetAt = animTime;
      }
    } else if (ev.type === 'bot_states') {
      if (!net.isHost() && Array.isArray(ev.bots)) {
        for (const bs of ev.bots) {
          const target = cars.find((c) => c.id === bs.id);
          if (target && target.isBot) {
            target.netTarget = bs;
          }
        }
      }
    } else if (ev.type === 'player_left') {
      const target = cars.find((c) => c.netId === ev.id);
      if (target && !target.isPlayer) {
        target.isRemote = false;
        target.isBot = true;
        target.name = target.name + ' (бот)';
      }
    }
  }

  // ---- Canvas DPI sizing ----
  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resizeCanvas);
  resizeCanvas();

  // ---- Coordinate conversion (screen <-> world) ----
  function screenToWorld(sx, sy) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    return {
      x: (sx - vw / 2) / cam.zoom + cam.x,
      y: (sy - vh / 2) / cam.zoom + cam.y
    };
  }

  function computeHubCameraTarget() {
    const b = currentTrack.bounds;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // Leave subtle breathing room for top bar & bottom upgrade dock
    const availW = Math.max(240, vw - 40);
    const availH = Math.max(220, vh - 190);
    const zoom = Math.min(availW / (b.maxX - b.minX), availH / (b.maxY - b.minY));
    return {
      x: b.cx,
      y: b.cy + 14 / zoom,
      zoom: Math.max(0.2, Math.min(1.05, zoom))
    };
  }

  // ---- Create Car Objects (always 10 cars on track!) ----
  function makeCar({ id, netId = null, name, isPlayer, isBot, isRemote, slot, appearance, stats, skill }) {
    const g = Tracks.getGridSlot(currentTrack, slot);
    const cl = Tracks.findClosest(currentTrack, g.x, g.y, -1);
    return {
      id,
      netId,
      name,
      isPlayer: !!isPlayer,
      isBot: !!isBot,
      isRemote: !!isRemote,
      slot,
      x: g.x,
      y: g.y,
      vx: 0,
      vy: 0,
      angle: g.angle,
      speed: 0,
      steerAngle: 0,
      braking: false,
      nitro: 1.0,
      nitroActive: false,
      exhaustPop: 0,
      appearance: { ...appearance },
      stats: { ...stats },
      skill: skill || 0.85,
      trackIdx: cl.idx,
      s: cl.s,
      prevS: cl.s,
      lap: 0,
      maxSector: 0, // tracks 0 -> 1 (0.25) -> 2 (0.5) -> 3 (0.75)
      totalProgress: cl.s - 1,
      finished: false,
      finishTime: 0,
      laneOffset: (slot % 2 === 0 ? -1 : 1) * (10 + (slot % 3) * 14),
      laneTimer: 2 + Math.random() * 4,
      onSurface: 'asphalt',
      wrongWay: false,
      netTarget: null,
      lastNetAt: 0,
      stuckTimer: 0
    };
  }

  function spawnAttractCars() {
    cars = [];
    skidmarks = [];
    particles = [];
    confetti = [];
    const myApp = Cfg.buildAppearancePayload(save);
    const myStats = Cfg.getCarStats(save.upgrades);

    // Player's own customized car drives smoothly in attract mode too!
    cars.push(makeCar({
      id: 'car_player',
      name: save.playerName || 'Гонщик',
      isPlayer: true,
      isBot: true, // AI drives during hub attract mode
      slot: 0,
      appearance: myApp,
      stats: myStats,
      skill: 0.96
    }));

    for (let i = 0; i < 9; i++) {
      const b = Cfg.BOT_ROSTER[i % Cfg.BOT_ROSTER.length];
      cars.push(makeCar({
        id: 'bot_' + i,
        name: b.name,
        isPlayer: false,
        isBot: true,
        slot: i + 1,
        appearance: {
          color: b.color,
          dark: b.dark,
          livery: b.livery,
          spoiler: b.spoiler,
          rim: b.rim,
          number: b.number,
          engineLevel: Math.max(1, Math.min(5, Math.round(b.skill * 4))),
          turboLevel: Math.max(1, Math.min(5, Math.round(b.skill * 4)))
        },
        stats: {
          maxSpeed: 295 + b.skill * 110,
          accel: 270 + b.skill * 120,
          grip: 1.0 + b.skill * 0.36,
          brake: 360 + b.skill * 160,
          nitroFactor: 1.0 + b.skill * 0.4
        },
        skill: b.skill
      }));
    }

    // Spread attract cars around the circuit so the track looks lively immediately!
    cars.forEach((c, idx) => {
      const s = (idx / cars.length) * 0.92;
      const p = Tracks.sampleAt(currentTrack, s);
      const lat = (idx % 2 === 0 ? -24 : 24);
      c.x = p.x + p.nx * lat;
      c.y = p.y + p.ny * lat;
      c.angle = p.angle;
      c.speed = 230;
      c.vx = Math.cos(p.angle) * c.speed;
      c.vy = Math.sin(p.angle) * c.speed;
      c.s = s;
      c.prevS = s;
      const cl = Tracks.findClosest(currentTrack, c.x, c.y, -1);
      c.trackIdx = cl.idx;
    });
  }

  function startRace({ multiplayer = false, assignments = [] } = {}) {
    sound.unlock();
    skidmarks = [];
    particles = [];
    confetti = [];
    cars = [];
    raceTime = 0;
    countdownTimer = 3.2;
    countdownStage = 1;
    currentLapStart = 0;
    bestLapTime = Infinity;
    lastDisplayedLap = 1;

    const myApp = Cfg.buildAppearancePayload(save);
    const myStats = Cfg.getCarStats(save.upgrades);

    // Clear stuck inputs
    Object.keys(keyInput).forEach((k) => { keyInput[k] = false; });
    Object.keys(btnInput).forEach((k) => { btnInput[k] = false; });
    syncInput();
    document.querySelectorAll('.ctrl-btn.pressed').forEach((el) => el.classList.remove('pressed'));

    const usedSlots = new Set();
    if (multiplayer && assignments.length > 0) {
      for (const a of assignments) {
        usedSlots.add(a.slot);
        const isMe = a.id === net.myId;
        const app = isMe ? myApp : (a.appearance || {
          color: '#3b82f6', dark: '#1e3a8a', livery: 'stripes', spoiler: 'sport', rim: '#dce3ec', number: a.slot + 1, engineLevel: 2, turboLevel: 2
        });
        cars.push(makeCar({
          id: isMe ? 'car_player' : 'net_' + a.id,
          netId: a.id,
          name: isMe ? (save.playerName || 'Гонщик') : (a.name || 'Игрок'),
          isPlayer: isMe,
          isBot: false,
          isRemote: !isMe,
          slot: a.slot,
          appearance: app,
          stats: myStats,
          skill: 1
        }));
      }
    } else {
      // Solo vs 9 Bots (10 racers total). Put player in slot 7 so overtaking feels exciting!
      const playerSlot = 7;
      usedSlots.add(playerSlot);
      cars.push(makeCar({
        id: 'car_player',
        name: save.playerName || 'Гонщик',
        isPlayer: true,
        isBot: false,
        slot: playerSlot,
        appearance: myApp,
        stats: myStats,
        skill: 1
      }));
    }

    // Fill remaining slots up to 10 with balanced AI bots
    const playerPower = myStats.powerScore / 100; // 0.2..1.0
    let botNum = 0;
    for (let slot = 0; slot < 10; slot++) {
      if (usedSlots.has(slot)) continue;
      const b = Cfg.BOT_ROSTER[botNum % Cfg.BOT_ROSTER.length];
      // Scale bot speed moderately with player's upgrade progress so upgrades feel rewarding!
      const pace = 0.78 + (b.skill - 0.72) * 0.78 + playerPower * 0.24;
      cars.push(makeCar({
        id: 'bot_' + botNum,
        name: b.name,
        isPlayer: false,
        isBot: true,
        slot,
        appearance: {
          color: b.color,
          dark: b.dark,
          livery: b.livery,
          spoiler: b.spoiler,
          rim: b.rim,
          number: b.number,
          engineLevel: Math.max(1, Math.min(5, Math.round(b.skill * 4))),
          turboLevel: Math.max(1, Math.min(5, Math.round(b.skill * 4)))
        },
        stats: {
          maxSpeed: Math.min(436, 326 * pace),
          accel: Math.min(440, 310 * pace),
          grip: 1.08 + b.skill * 0.28,
          brake: 420 + b.skill * 140,
          nitroFactor: 1.0 + b.skill * 0.3
        },
        skill: b.skill
      }));
      botNum++;
    }

    // Snap camera near player car immediately
    const me = getPlayerCar();
    if (me) {
      cam.x = me.x;
      cam.y = me.y;
      cam.zoom = 0.92;
    }

    gameState = 'countdown';
    canvas.classList.add('in-race');
    $('hub-ui').classList.add('hidden');
    $('race-ui').classList.remove('hidden');
    $('hud-lap-total').textContent = String(selectedLaps);
    $('hud-lap-val').textContent = '1';
    $('hud-time-val').textContent = '0:00.00';
    $('wrong-way').classList.add('hidden');
    $('lap-toast').classList.add('hidden');
    updateCountdownBanner(3);
    sound.playCountdown(false);
  }

  function exitToHub() {
    gameState = 'hub';
    sound.stopContinuous();
    canvas.classList.remove('in-race');
    $('race-ui').classList.add('hidden');
    $('hub-ui').classList.remove('hidden');
    $('countdown-banner').classList.add('hidden');
    $('wrong-way').classList.add('hidden');
    closeAllModals();
    spawnAttractCars();
    refreshHubUI();
  }

  function getPlayerCar() {
    return cars.find((c) => c.isPlayer) || cars[0];
  }

  function updateCountdownBanner(val) {
    const el = $('countdown-banner');
    el.classList.remove('hidden', 'go');
    if (val === 'GO') {
      el.textContent = 'СТАРТ!';
      el.classList.add('go');
    } else {
      el.textContent = String(val);
    }
    // Retrigger pop animation
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
  }

  // ---- AI Steering & Throttle ----
  function computeBotInput(car, dt) {
    car.laneTimer -= dt;
    if (car.laneTimer <= 0) {
      car.laneTimer = 2.4 + Math.random() * 3.8;
      car.laneOffset = (Math.random() - 0.5) * (currentTrack.halfWidth * 1.15);
    }

    const lookAhead = 0.042 + Math.min(0.035, Math.abs(car.speed) / 8000);
    const targetP = Tracks.sampleAt(currentTrack, car.s + lookAhead);
    const farP = Tracks.sampleAt(currentTrack, car.s + lookAhead * 2.1);
    const tx = targetP.x + targetP.nx * car.laneOffset;
    const ty = targetP.y + targetP.ny * car.laneOffset;

    const desiredAngle = Math.atan2(ty - car.y, tx - car.x);
    let diff = desiredAngle - car.angle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    const turn = Math.max(-1, Math.min(1, diff * 2.8));
    const curveSeverity = Math.max(Math.abs(targetP.curvature), Math.abs(farP.curvature));
    const targetSpeed = car.stats.maxSpeed * (curveSeverity > 0.34 ? 0.68 : curveSeverity > 0.2 ? 0.84 : 1.0);

    const up = car.speed < targetSpeed;
    const down = car.speed > targetSpeed + 55;
    const nitro = gameState === 'racing' && !car.finished && curveSeverity < 0.09 && car.nitro > 0.62 && Math.abs(diff) < 0.22;

    return {
      up,
      down,
      left: turn < -0.1,
      right: turn > 0.1,
      steerMag: turn,
      nitro
    };
  }

  // ---- Car Physics Step ----
  function updateCarPhysics(car, ctrl, dt, allowMovement) {
    if (car.isRemote && !car.isBot) {
      // Smoothly interpolate remote Wi-Fi players
      if (car.netTarget) {
        const lerp = Math.min(1, dt * 13);
        car.x += (car.netTarget.x - car.x) * lerp;
        car.y += (car.netTarget.y - car.y) * lerp;
        let da = car.netTarget.a - car.angle;
        while (da > Math.PI) da -= Math.PI * 2;
        while (da < -Math.PI) da += Math.PI * 2;
        car.angle += da * lerp;
        car.speed = car.netTarget.sp || 0;
        car.nitroActive = !!car.netTarget.ni;
        car.steerAngle = car.netTarget.st || 0;
        car.braking = !!car.netTarget.br;
        car.lap = car.netTarget.lap || 0;
        car.s = car.netTarget.s || 0;
        car.totalProgress = car.netTarget.tp !== undefined ? car.netTarget.tp : (car.lap + car.s);
        car.finished = !!car.netTarget.fin;
        if (car.finished && !car.finishTime) car.finishTime = car.netTarget.ft || raceTime;
      }
      return;
    }

    if (!allowMovement) {
      car.braking = true;
      car.steerAngle = ((ctrl.right ? 1 : 0) - (ctrl.left ? 1 : 0)) * 0.6;
      return;
    }

    const fwdX = Math.cos(car.angle);
    const fwdY = Math.sin(car.angle);
    const rightX = -fwdY;
    const rightY = fwdX;

    // Decompose velocity into forward & lateral components for crisp arcade drift
    let fwdVel = car.vx * fwdX + car.vy * fwdY;
    let latVel = car.vx * rightX + car.vy * rightY;

    // Surface check
    const cl = Tracks.findClosest(currentTrack, car.x, car.y, car.trackIdx);
    car.trackIdx = cl.idx;
    const absD = cl.dist;
    const kerbEdge = currentTrack.halfWidth + currentTrack.kerbWidth;
    let surfaceGrip = 1.0;
    let surfaceSpeedCap = 1.0;
    let surfaceDrag = 0.72;
    if (absD <= currentTrack.halfWidth) {
      car.onSurface = 'asphalt';
    } else if (absD <= kerbEdge) {
      car.onSurface = 'kerb';
      surfaceGrip = 0.94;
      surfaceSpeedCap = 0.97;
    } else {
      car.onSurface = 'offroad';
      const tireBonus = (car.stats.grip - 1.0) * 0.32;
      surfaceGrip = Math.min(0.92, 0.56 + tireBonus);
      surfaceSpeedCap = Math.min(0.86, 0.62 + tireBonus);
      surfaceDrag = 2.05;
    }

    // Nitro handling
    const wantNitro = !!ctrl.nitro && car.nitro > 0.04 && !ctrl.down && fwdVel > 40;
    car.nitroActive = wantNitro;
    let speedMul = surfaceSpeedCap;
    let accelMul = 1.0;
    if (wantNitro) {
      const nf = car.stats.nitroFactor || 1.0;
      speedMul *= 1.24 + (nf - 1) * 0.14;
      accelMul *= 1.48 + (nf - 1) * 0.18;
      car.nitro = Math.max(0, car.nitro - dt * (0.42 / Math.pow(nf, 0.55)));
    } else {
      const recharge = 0.095 * (car.stats.nitroFactor || 1.0);
      car.nitro = Math.min(1, car.nitro + dt * recharge);
    }

    const maxSpd = car.stats.maxSpeed * speedMul;
    const maxRev = -125;

    car.braking = false;
    if (ctrl.up) {
      const wasSlow = fwdVel < 80;
      fwdVel += car.stats.accel * accelMul * dt;
      if (wasSlow && car.stats.accel > 350 && Math.random() < 0.08) {
        car.exhaustPop = 1.0;
      }
    } else if (ctrl.down) {
      car.braking = true;
      if (fwdVel > 15) {
        fwdVel -= car.stats.brake * dt;
      } else {
        fwdVel -= 195 * dt;
      }
    } else {
      // Natural coasting drag
      const drag = Math.exp(-surfaceDrag * dt);
      fwdVel *= drag;
      if (Math.abs(fwdVel) < 4) fwdVel = 0;
    }

    if (fwdVel > maxSpd) {
      fwdVel += (maxSpd - fwdVel) * Math.min(1, dt * 4.5);
    }
    if (fwdVel < maxRev) fwdVel = maxRev;

    // Steering response
    const steerInput = ctrl.steerMag !== undefined ? ctrl.steerMag : ((ctrl.right ? 1 : 0) - (ctrl.left ? 1 : 0));
    car.steerAngle += (steerInput - car.steerAngle) * Math.min(1, dt * 13);

    const speedTurnFactor = Math.min(1, Math.abs(fwdVel) / 85);
    const revSign = fwdVel >= -5 ? 1 : -1;
    const highSpeedTight = 1 - Math.min(0.28, Math.abs(fwdVel) / 920);
    const turnRate = (2.15 + (car.stats.grip - 1.0) * 1.15) * highSpeedTight;
    car.angle += steerInput * turnRate * speedTurnFactor * revSign * dt;

    // Damp lateral slip according to tire grip (lower damping = juicier drift!)
    const gripDamp = (4.8 + (car.stats.grip - 1.0) * 5.2) * surfaceGrip;
    latVel *= Math.exp(-gripDamp * dt);

    // Recompose world velocity using new heading
    const nfx = Math.cos(car.angle);
    const nfy = Math.sin(car.angle);
    const nrx = -nfy;
    const nry = nfx;
    car.vx = nfx * fwdVel + nrx * latVel;
    car.vy = nfy * fwdVel + nry * latVel;

    car.x += car.vx * dt;
    car.y += car.vy * dt;
    car.speed = fwdVel;
    car.exhaustPop = Math.max(0, car.exhaustPop - dt * 6);

    // Keep car strictly inside outer barrier wall
    const clAfter = Tracks.findClosest(currentTrack, car.x, car.y, car.trackIdx);
    car.trackIdx = clAfter.idx;
    const maxAllowed = currentTrack.barrierDist - 16;
    if (clAfter.dist > maxAllowed) {
      const p = clAfter.point;
      const sign = clAfter.signedDist >= 0 ? 1 : -1;
      const nx = p.nx * sign;
      const ny = p.ny * sign;
      car.x = p.x + nx * maxAllowed;
      car.y = p.y + ny * maxAllowed;
      const vn = car.vx * nx + car.vy * ny;
      if (vn > 0) {
        car.vx -= nx * vn * 1.32;
        car.vy -= ny * vn * 1.32;
        car.vx *= 0.82;
        car.vy *= 0.82;
        if (Math.abs(vn) > 65) {
          spawnSparks(car.x + nx * 14, car.y + ny * 14, 6);
          if (car.isPlayer && gameState === 'racing') {
            cam.shake = Math.min(8, vn * 0.032);
            sound.playBump(vn / 240);
          }
        }
      }
    }

    // Wrong-way check
    const align = Math.cos(car.angle) * clAfter.point.tx + Math.sin(car.angle) * clAfter.point.ty;
    car.wrongWay = gameState === 'racing' && !car.finished && car.speed > 35 && align < -0.45;

    // Skidmarks & dust particles
    const isDrifting = Math.abs(latVel) > 58 && Math.abs(fwdVel) > 95;
    if ((isDrifting || (car.braking && Math.abs(fwdVel) > 150)) && car.onSurface !== 'offroad') {
      const rx = car.x - nfx * 15;
      const ry = car.y - nfy * 15;
      for (const side of [-11, 11]) {
        skidmarks.push({
          x: rx + nrx * side,
          y: ry + nry * side,
          a: car.angle,
          alpha: 0.42
        });
      }
      if (skidmarks.length > 520) skidmarks.splice(0, skidmarks.length - 520);
    }

    if (car.onSurface === 'offroad' && Math.abs(fwdVel) > 55 && Math.random() < 0.65) {
      const col = currentTrack.theme === 'sunset' ? 'rgba(218, 165, 110, 0.7)' : 'rgba(130, 112, 82, 0.65)';
      particles.push({
        x: car.x - nfx * 18 + (Math.random() - 0.5) * 16,
        y: car.y - nfy * 18 + (Math.random() - 0.5) * 16,
        vx: (Math.random() - 0.5) * 40,
        vy: (Math.random() - 0.5) * 40,
        r: 5 + Math.random() * 6,
        life: 0.45 + Math.random() * 0.25,
        maxLife: 0.7,
        color: col
      });
    }

    if (car.nitroActive && Math.random() < 0.8) {
      particles.push({
        x: car.x - nfx * 28 + (Math.random() - 0.5) * 10,
        y: car.y - nfy * 28 + (Math.random() - 0.5) * 10,
        vx: -nfx * 90 + (Math.random() - 0.5) * 30,
        vy: -nfy * 90 + (Math.random() - 0.5) * 30,
        r: 4 + Math.random() * 4,
        life: 0.22 + Math.random() * 0.14,
        maxLife: 0.36,
        color: Math.random() < 0.5 ? '#38bdf8' : '#fde047'
      });
    }

    // Track progress & anti-cheat lap counting
    car.prevS = car.s;
    car.s = clAfter.s;
    if (car.s >= 0.2 && car.s <= 0.45 && car.maxSector === 0) car.maxSector = 1;
    else if (car.s >= 0.45 && car.s <= 0.7 && car.maxSector === 1) car.maxSector = 2;
    else if (car.s >= 0.7 && car.s <= 0.96 && car.maxSector === 2) car.maxSector = 3;

    // Cross start/finish line forward with all 3 sectors visited
    if (car.prevS > 0.82 && car.s < 0.18 && car.maxSector >= 2) {
      car.lap += 1;
      car.maxSector = 0;

      if (gameState === 'racing') {
        if (car.isPlayer) {
          const lapDuration = raceTime - currentLapStart;
          if (lapDuration > 2 && lapDuration < bestLapTime) bestLapTime = lapDuration;
          currentLapStart = raceTime;

          if (car.lap >= selectedLaps && !car.finished) {
            car.finished = true;
            car.finishTime = raceTime;
            finishRace();
          } else if (car.lap < selectedLaps) {
            sound.playLap();
            showLapToast(`КРУГ ${car.lap + 1}/${selectedLaps}`);
          }
        } else if (car.lap >= selectedLaps && !car.finished) {
          car.finished = true;
          car.finishTime = raceTime;
        }
      }
    }

    // Smooth continuous total progress (grid starts slightly behind 0)
    if (car.lap === 0 && car.maxSector === 0 && car.s > 0.75) {
      car.totalProgress = car.s - 1;
    } else {
      car.totalProgress = car.lap + car.s;
    }

    if (car.isPlayer && gameState === 'racing') {
      sound.updateCarSound(
        Math.abs(fwdVel) / car.stats.maxSpeed,
        ctrl.up ? 1 : 0,
        isDrifting,
        car.nitroActive,
        true
      );
    }
  }

  function resolveCarCollisions() {
    const minDist = 31;
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) {
        const a = cars[i];
        const b = cars[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= minDist * minDist || d2 < 0.001) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const ny = dy / d;
        const overlap = (minDist - d) * 0.52;

        if (!a.isRemote) { a.x -= nx * overlap; a.y -= ny * overlap; }
        if (!b.isRemote) { b.x += nx * overlap; b.y += ny * overlap; }

        const rvx = b.vx - a.vx;
        const rvy = b.vy - a.vy;
        const relN = rvx * nx + rvy * ny;
        if (relN < 0) {
          const imp = -relN * 0.58;
          if (!a.isRemote) { a.vx -= nx * imp; a.vy -= ny * imp; }
          if (!b.isRemote) { b.vx += nx * imp; b.vy += ny * imp; }
          if (Math.abs(relN) > 55) {
            spawnSparks((a.x + b.x) / 2, (a.y + b.y) / 2, 5);
            if ((a.isPlayer || b.isPlayer) && gameState === 'racing') {
              cam.shake = Math.min(7, Math.abs(relN) * 0.03);
              sound.playBump(Math.abs(relN) / 200);
            }
          }
        }
      }
    }
  }

  function spawnSparks(x, y, count) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 60 + Math.random() * 140;
      particles.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        r: 2.2 + Math.random() * 2,
        life: 0.22 + Math.random() * 0.14,
        maxLife: 0.36,
        color: Math.random() < 0.5 ? '#fef08a' : '#fb923c'
      });
    }
  }

  function spawnConfetti() {
    const cols = ['#ef4444', '#facc15', '#22c55e', '#38bdf8', '#f8fafc', '#f97316'];
    const me = getPlayerCar();
    const ox = me ? me.x : currentTrack.bounds.cx;
    const oy = me ? me.y : currentTrack.bounds.cy;
    for (let i = 0; i < 90; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 80 + Math.random() * 260;
      confetti.push({
        x: ox,
        y: oy,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 40,
        size: 5 + Math.random() * 6,
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 10,
        color: cols[Math.floor(Math.random() * cols.length)],
        life: 2.2 + Math.random() * 1.4
      });
    }
  }

  function getStandings() {
    return [...cars].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.totalProgress - a.totalProgress;
    });
  }

  function finishRace() {
    gameState = 'finished';
    sound.stopContinuous();
    spawnConfetti();

    const standings = getStandings();
    const me = getPlayerCar();
    const pos = Math.max(1, standings.indexOf(me) + 1);
    const reward = Cfg.RACE_REWARDS[Math.min(pos - 1, Cfg.RACE_REWARDS.length - 1)] || 50;

    save.coins += reward;
    save.races = (save.races || 0) + 1;
    if (pos === 1) save.wins = (save.wins || 0) + 1;
    const prevBest = save.bestTimes[currentTrack.id];
    if (!prevBest || me.finishTime < prevBest) {
      save.bestTimes[currentTrack.id] = me.finishTime;
    }
    Cfg.persistSave(save);
    sound.playFinish(pos <= 3);

    $('results-track-label').textContent = currentTrack.name;
    $('results-title').textContent = pos === 1 ? '1 место! Победа!' : `${pos} место из 10`;
    $('results-trophy').textContent = pos === 1 ? '🏆' : pos === 2 ? '🥈' : pos === 3 ? '🥉' : '🏁';
    $('results-coins-earned').textContent = String(reward);
    $('results-time').textContent = Cfg.formatTime(me.finishTime);
    $('results-best-lap').textContent = Number.isFinite(bestLapTime) ? Cfg.formatTime(bestLapTime) : Cfg.formatTime(me.finishTime / selectedLaps);

    const table = $('results-table');
    table.innerHTML = '';
    standings.forEach((c, idx) => {
      const row = document.createElement('div');
      row.className = 'res-row' + (c.isPlayer ? ' me' : '');
      const timeStr = c.finished
        ? Cfg.formatTime(c.finishTime)
        : `Круг ${Math.min(selectedLaps, c.lap + 1)}/${selectedLaps}`;
      row.innerHTML = `
        <span class="res-pos tabular">#${idx + 1}</span>
        <span class="res-dot" style="background:${c.appearance.color}"></span>
        <span>${escapeHtml(c.name)}${c.isPlayer ? ' (Вы)' : ''}</span>
        <span class="res-time tabular">${timeStr}</span>
      `;
      table.appendChild(row);
    });

    openModal('modal-results');
  }

  // ---- Main Simulation & Render Loop ----
  function tick(now) {
    const rawDt = (now - lastFrameTime) / 1000;
    lastFrameTime = now;
    const dt = Math.min(rawDt, 0.05);
    animTime += dt;
    showcaseAngle += dt * 0.55;

    // Update garage showcase preview if open
    if (!$('modal-garage').classList.contains('hidden')) {
      renderer.renderShowcaseCar($('garage-car-canvas'), Cfg.buildAppearancePayload(save), showcaseAngle);
    }
    if (!$('modal-start').classList.contains('hidden')) {
      renderer.renderShowcaseCar($('start-car-preview'), Cfg.buildAppearancePayload(save), showcaseAngle * 0.6);
    }

    if (gameState !== 'paused') {
      if (gameState === 'countdown') {
        countdownTimer -= dt;
        const newStage = countdownTimer > 2.2 ? 1 : countdownTimer > 1.2 ? 2 : countdownTimer > 0.2 ? 3 : 4;
        if (newStage !== countdownStage) {
          countdownStage = newStage;
          if (countdownStage <= 3) {
            updateCountdownBanner(4 - countdownStage);
            sound.playCountdown(false);
          } else {
            updateCountdownBanner('GO');
            sound.playCountdown(true);
            gameState = 'racing';
            setTimeout(() => {
              if (gameState === 'racing' || gameState === 'finished') {
                $('countdown-banner').classList.add('hidden');
              }
            }, 680);
          }
        }
      }

      if (gameState === 'racing' || gameState === 'finished') {
        raceTime += dt;
      }

      const allowMove = gameState === 'hub' || gameState === 'racing' || gameState === 'finished';

      for (const c of cars) {
        let ctrl;
        if (c.isPlayer && (gameState === 'racing' || gameState === 'countdown')) {
          ctrl = input;
        } else if (c.isBot || (c.isPlayer && (gameState === 'hub' || gameState === 'finished'))) {
          ctrl = computeBotInput(c, dt);
        } else {
          ctrl = { up: false, down: false, left: false, right: false, nitro: false };
        }
        updateCarPhysics(c, ctrl, dt, allowMove);
      }

      if (allowMove) resolveCarCollisions();

      // Network sync @ 20Hz during multiplayer race
      if (net.isInMultiplayerRace() && (gameState === 'racing' || gameState === 'countdown' || gameState === 'finished')) {
        netSyncTimer -= dt;
        if (netSyncTimer <= 0) {
          netSyncTimer = 0.05;
          const me = getPlayerCar();
          if (me) {
            net.sendCarState({
              x: Math.round(me.x * 10) / 10,
              y: Math.round(me.y * 10) / 10,
              a: Math.round(me.angle * 1000) / 1000,
              sp: Math.round(me.speed),
              ni: me.nitroActive ? 1 : 0,
              st: Math.round(me.steerAngle * 100) / 100,
              br: me.braking ? 1 : 0,
              lap: me.lap,
              s: Math.round(me.s * 1000) / 1000,
              tp: Math.round(me.totalProgress * 1000) / 1000,
              fin: me.finished ? 1 : 0,
              ft: me.finishTime
            });
          }
          if (net.isHost()) {
            const botsPayload = cars.filter((c) => c.isBot).map((c) => ({
              id: c.id,
              x: Math.round(c.x * 10) / 10,
              y: Math.round(c.y * 10) / 10,
              a: Math.round(c.angle * 1000) / 1000,
              sp: Math.round(c.speed),
              ni: c.nitroActive ? 1 : 0,
              st: Math.round(c.steerAngle * 100) / 100,
              br: c.braking ? 1 : 0,
              lap: c.lap,
              s: Math.round(c.s * 1000) / 1000,
              tp: Math.round(c.totalProgress * 1000) / 1000,
              fin: c.finished ? 1 : 0,
              ft: c.finishTime
            }));
            net.sendBotStates(botsPayload);
          }
        }
      }

      // Fade skidmarks & update VFX particles
      for (let i = skidmarks.length - 1; i >= 0; i--) {
        skidmarks[i].alpha -= dt * 0.04;
        if (skidmarks[i].alpha <= 0.01) skidmarks.splice(i, 1);
      }
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
        if (p.life <= 0) particles.splice(i, 1);
      }
      for (let i = confetti.length - 1; i >= 0; i--) {
        const c = confetti[i];
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.vx *= 0.96;
        c.vy = c.vy * 0.96 + 90 * dt;
        c.rot += c.vr * dt;
        c.life -= dt;
        if (c.life <= 0) confetti.splice(i, 1);
      }
      for (let i = clickRipples.length - 1; i >= 0; i--) {
        clickRipples[i].t += dt;
        if (clickRipples[i].t > 0.65) clickRipples.splice(i, 1);
      }
    }

    // Smooth Camera
    if (gameState === 'hub') {
      const target = computeHubCameraTarget();
      cam.x += (target.x - cam.x) * Math.min(1, dt * 6);
      cam.y += (target.y - cam.y) * Math.min(1, dt * 6);
      cam.zoom += (target.zoom - cam.zoom) * Math.min(1, dt * 6);
    } else {
      const me = getPlayerCar();
      if (me) {
        const leadDist = Math.min(115, Math.abs(me.speed) * 0.25);
        const tx = me.x + Math.cos(me.angle) * leadDist;
        const ty = me.y + Math.sin(me.angle) * leadDist;
        cam.x += (tx - cam.x) * Math.min(1, dt * 7);
        cam.y += (ty - cam.y) * Math.min(1, dt * 7);
        const vw = window.innerWidth;
        const baseZ = vw < 680 ? 0.68 : 0.92;
        const speedZoom = baseZ - Math.min(0.18, Math.abs(me.speed) / 2600);
        cam.zoom += (speedZoom - cam.zoom) * Math.min(1, dt * 3.5);
      }
    }
    cam.shake = Math.max(0, cam.shake - dt * 22);

    renderFrame();
    updateRaceHUD();
    requestAnimationFrame(tick);
  }

  function renderFrame() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    ctx.clearRect(0, 0, vw, vh);

    // Fill seamless viewport-wide mowed stripes matching track theme (zero edge seams!)
    renderer.drawSeamlessBackground(ctx, currentTrack, vw, vh, cam);

    const sx = cam.shake > 0 ? (Math.random() - 0.5) * cam.shake * 2 : 0;
    const sy = cam.shake > 0 ? (Math.random() - 0.5) * cam.shake * 2 : 0;

    ctx.save();
    ctx.translate(vw / 2 + sx, vh / 2 + sy);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.x, -cam.y);

    // 1. Pre-baked high-detail track & environment
    const baked = renderer.getBakedTrack(currentTrack);
    ctx.drawImage(baked, 0, 0);

    // 2. Track hover glow on hub screen
    if (gameState === 'hub' && hoverTrack && !anyModalOpen()) {
      renderer.drawTrackHighlight(ctx, currentTrack, (Math.sin(animTime * 4) + 1) * 0.5);
    }

    // 3. Persistent fading tire skidmarks
    for (const sm of skidmarks) {
      ctx.save();
      ctx.translate(sm.x, sm.y);
      ctx.rotate(sm.a);
      ctx.fillStyle = `rgba(18, 20, 24, ${sm.alpha})`;
      ctx.fillRect(-5, -2, 10, 4);
      ctx.restore();
    }

    // 4. Click ripple feedback
    for (const rip of clickRipples) {
      const p = rip.t / 0.65;
      ctx.strokeStyle = `rgba(255, 232, 120, ${1 - p})`;
      ctx.lineWidth = 6 * (1 - p);
      ctx.beginPath();
      ctx.arc(rip.x, rip.y, 18 + p * 110, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 5. All 10 cars (bodies pass realistically underneath the gantry)
    const isNight = currentTrack.theme === 'night';
    for (const c of cars) {
      renderer.drawCar(ctx, c, {
        isNight,
        showLabel: false
      });
    }

    // 6. Overhead start/finish steel gantry drawn ABOVE car bodies for 2.5D depth
    renderer.drawGantry(ctx, currentTrack, gameState === 'countdown' ? countdownStage : (gameState === 'racing' ? 4 : 0), animTime);

    // 6b. Driver nameplate labels ALWAYS on top so gantry never clips them
    for (const c of cars) {
      if (gameState !== 'hub' || c.isPlayer) {
        renderer.drawCarLabel(ctx, c);
      }
    }

    // 7. Particles (dust, sparks, nitro embers)
    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 8. Finish confetti
    for (const c of confetti) {
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.fillStyle = c.color;
      ctx.globalAlpha = Math.min(1, c.life);
      ctx.fillRect(-c.size / 2, -c.size / 4, c.size, c.size / 2);
      ctx.restore();
    }

    ctx.restore();

    // 9. Minimap overlay during active race
    if (gameState !== 'hub') {
      const mmW = vw < 680 ? 116 : 168;
      const mmH = vw < 680 ? 80 : 114;
      renderer.drawMinimap(ctx, currentTrack, cars, vw - mmW - 14, 62, mmW, mmH);
    }
  }

  function updateRaceHUD() {
    if (gameState === 'hub') return;
    const me = getPlayerCar();
    if (!me) return;
    const standings = getStandings();
    const pos = Math.max(1, standings.indexOf(me) + 1);
    $('hud-pos-val').textContent = String(pos);
    $('hud-lap-val').textContent = String(Math.min(selectedLaps, me.lap + 1));
    $('hud-time-val').textContent = Cfg.formatTime(raceTime);
    const kmh = Math.round(Math.abs(me.speed) * 0.56);
    $('hud-speed-val').textContent = String(kmh);
    $('hud-nitro-fill').style.width = `${Math.round(me.nitro * 100)}%`;
    $('wrong-way').classList.toggle('hidden', !me.wrongWay);
  }

  // ---- Track clicking interaction ("Начать игру?") ----
  function isPointNearTrack(wx, wy) {
    const cl = Tracks.findClosest(currentTrack, wx, wy, -1);
    return cl.dist <= currentTrack.barrierDist + 55;
  }

  canvas.addEventListener('pointermove', (ev) => {
    if (gameState !== 'hub' || anyModalOpen()) {
      hoverTrack = false;
      return;
    }
    const w = screenToWorld(ev.clientX, ev.clientY);
    hoverTrack = isPointNearTrack(w.x, w.y);
  });

  canvas.addEventListener('pointerdown', (ev) => {
    sound.unlock();
    if (gameState !== 'hub' || anyModalOpen()) return;
    const w = screenToWorld(ev.clientX, ev.clientY);
    clickRipples.push({ x: w.x, y: w.y, t: 0 });
    sound.playClick();
    openStartModal();
  });

  $('track-tap-hint').addEventListener('click', () => {
    sound.unlock();
    sound.playClick();
    openStartModal();
  });

  // ---- Modals & UI helpers ----
  function anyModalOpen() {
    return Array.from(document.querySelectorAll('.modal-backdrop')).some((el) => !el.classList.contains('hidden'));
  }

  function closeAllModals() {
    document.querySelectorAll('.modal-backdrop').forEach((el) => el.classList.add('hidden'));
  }

  function openModal(id) {
    closeAllModals();
    $(id).classList.remove('hidden');
  }

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.playClick();
      $(btn.dataset.closeModal).classList.add('hidden');
    });
  });

  document.querySelectorAll('.modal-backdrop').forEach((bd) => {
    bd.addEventListener('click', (ev) => {
      if (ev.target === bd && bd.id !== 'modal-results' && bd.id !== 'modal-pause') {
        bd.classList.add('hidden');
      }
    });
  });

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
  }

  function showLapToast(msg) {
    const el = $('lap-toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(lapToastTimer);
    lapToastTimer = setTimeout(() => el.classList.add('hidden'), 1500);
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (m) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[m]));
  }

  // ---- Hub UI Rendering ----
  function renderTrackTabs() {
    const wrap = $('track-tabs');
    wrap.innerHTML = '';
    for (const tr of Tracks.TRACKS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'track-tab' + (tr.id === currentTrack.id ? ' active' : '');
      btn.textContent = tr.name;
      btn.addEventListener('click', () => {
        sound.playClick();
        selectTrack(tr.id);
      });
      wrap.appendChild(btn);
    }
  }

  function selectTrack(id) {
    currentTrack = Tracks.getTrack(id);
    save.selectedTrack = currentTrack.id;
    Cfg.persistSave(save);
    renderTrackTabs();
    if (gameState === 'hub') spawnAttractCars();
    if (!$('modal-start').classList.contains('hidden')) renderStartModal();
  }

  function refreshHubUI() {
    $('hub-coins').textContent = String(save.coins);
    $('hub-wins').textContent = String(save.wins || 0);
    $('garage-coins').textContent = String(save.coins);
    $('dock-engine-lvl').textContent = `Ур. ${save.upgrades.engine}/5`;
    $('dock-turbo-lvl').textContent = `Ур. ${save.upgrades.turbo}/5`;
    $('dock-tires-lvl').textContent = `Ур. ${save.upgrades.tires}/5`;
    $('dock-nitro-lvl').textContent = `Ур. ${save.upgrades.nitro}/5`;

    const paint = Cfg.getPaint(save.appearance.paint);
    const swatch = $('dock-color-swatch');
    swatch.textContent = '';
    swatch.style.background = paint.hex;
    swatch.style.boxShadow = `inset 0 0 0 2px rgba(255,255,255,0.45)`;

    const soundIco = save.soundEnabled !== false ? '🔊' : '🔇';
    $('sound-icon').textContent = soundIco;
    $('race-sound-icon').textContent = soundIco;

    // Live-update player's car in hub attract mode
    const me = getPlayerCar();
    if (me && gameState === 'hub') {
      me.appearance = Cfg.buildAppearancePayload(save);
      me.name = save.playerName || 'Гонщик';
      me.stats = Cfg.getCarStats(save.upgrades);
    }
    net.updateProfile(save.playerName || 'Гонщик', Cfg.buildAppearancePayload(save));
  }

  // ---- Start Modal ----
  function openStartModal() {
    renderStartModal();
    openModal('modal-start');
  }

  function renderStartModal() {
    $('start-track-subtitle').textContent = currentTrack.subtitle;
    const paint = Cfg.getPaint(save.appearance.paint);
    const stats = Cfg.getCarStats(save.upgrades);
    $('start-car-name').textContent = paint.name;
    $('start-car-power').textContent = `${stats.powerScore}%`;

    const seg = $('start-track-seg');
    seg.innerHTML = '';
    for (const tr of Tracks.TRACKS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'seg-btn' + (tr.id === currentTrack.id ? ' active' : '');
      b.textContent = tr.name;
      b.addEventListener('click', () => {
        sound.playClick();
        selectTrack(tr.id);
      });
      seg.appendChild(b);
    }

    $('mode-bots').classList.toggle('active', startModalMode === 'bots');
    $('mode-wifi').classList.toggle('active', startModalMode === 'wifi');
    document.querySelectorAll('#start-laps-seg .seg-btn').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.laps) === selectedLaps);
    });
    $('btn-confirm-start').textContent = startModalMode === 'wifi' ? 'Открыть Wi-Fi лобби' : 'Начать гонку!';
  }

  $('mode-bots').addEventListener('click', () => {
    sound.playClick();
    startModalMode = 'bots';
    renderStartModal();
  });

  $('mode-wifi').addEventListener('click', () => {
    sound.playClick();
    startModalMode = 'wifi';
    renderStartModal();
  });

  document.querySelectorAll('#start-laps-seg .seg-btn').forEach((b) => {
    b.addEventListener('click', () => {
      sound.playClick();
      selectedLaps = Number(b.dataset.laps) || 3;
      save.laps = selectedLaps;
      Cfg.persistSave(save);
      renderStartModal();
    });
  });

  $('btn-confirm-start').addEventListener('click', () => {
    sound.playClick();
    if (startModalMode === 'wifi') {
      openWifiModal();
    } else {
      closeAllModals();
      startRace({ multiplayer: false });
    }
  });

  // ---- Garage & Upgrades ----
  function openGarage(tab = 'upgrades', focus = null) {
    focusUpgradeId = focus;
    switchGarageTab(tab);
    $('input-player-name').value = save.playerName || 'Гонщик';
    renderGarage();
    openModal('modal-garage');
  }

  function switchGarageTab(tab) {
    document.querySelectorAll('.gtab').forEach((b) => b.classList.toggle('active', b.dataset.gtab === tab));
    $('garage-tab-upgrades').classList.toggle('hidden', tab !== 'upgrades');
    $('garage-tab-style').classList.toggle('hidden', tab !== 'style');
  }

  document.querySelectorAll('.gtab').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.playClick();
      switchGarageTab(btn.dataset.gtab);
    });
  });

  document.querySelectorAll('[data-open-garage]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.unlock();
      sound.playClick();
      openGarage(btn.dataset.openGarage, btn.dataset.focusUpgrade || null);
    });
  });

  $('input-player-name').addEventListener('input', (ev) => {
    save.playerName = ev.target.value.slice(0, 16) || 'Гонщик';
    Cfg.persistSave(save);
    refreshHubUI();
  });

  function renderGarage() {
    $('garage-coins').textContent = String(save.coins);
    const stats = Cfg.getCarStats(save.upgrades);

    // Stat summary bars
    const bars = [
      { label: 'Скорость', val: `${Math.round(stats.maxSpeed * 0.56)} км/ч`, pct: (save.upgrades.engine / 5) * 100 },
      { label: 'Разгон', val: `Ур. ${save.upgrades.turbo}`, pct: (save.upgrades.turbo / 5) * 100 },
      { label: 'Управление', val: `Ур. ${save.upgrades.tires}`, pct: (save.upgrades.tires / 5) * 100 },
      { label: 'Тормоза', val: `Ур. ${save.upgrades.brakes}`, pct: (save.upgrades.brakes / 5) * 100 },
      { label: 'Нитро', val: `Ур. ${save.upgrades.nitro}`, pct: (save.upgrades.nitro / 5) * 100 }
    ];
    $('garage-stats-bars').innerHTML = bars.map((b) => `
      <div class="stat-bar-row">
        <div class="stat-bar-top"><span>${b.label}</span><strong class="tabular">${b.val}</strong></div>
        <div class="stat-bar-track"><div class="stat-bar-fill" style="width:${b.pct}%"></div></div>
      </div>
    `).join('');

    // Upgrades list
    const upWrap = $('garage-tab-upgrades');
    upWrap.innerHTML = '';
    for (const id of Cfg.UPGRADE_ORDER) {
      const def = Cfg.UPGRADES[id];
      const lvl = save.upgrades[id] || 1;
      const isMax = lvl >= def.maxLevel;
      const cost = isMax ? 0 : def.costs[lvl];
      const canAfford = save.coins >= cost;

      const row = document.createElement('div');
      row.className = 'upgrade-row' + (focusUpgradeId === id ? ' highlight' : '');
      let pips = '';
      for (let i = 1; i <= def.maxLevel; i++) {
        pips += `<span class="pip${i <= lvl ? ' filled' : ''}"></span>`;
      }
      row.innerHTML = `
        <div class="upgrade-info">
          <div class="upgrade-ico">${def.icon}</div>
          <div>
            <div class="upgrade-name">${def.name} · ${def.stat}</div>
            <div class="upgrade-desc">${def.desc}</div>
            <div class="level-pips">${pips}</div>
          </div>
        </div>
        <button type="button" class="upgrade-buy-btn" ${isMax ? 'disabled' : ''}>
          ${isMax ? 'МАКС' : `Улучшить · ${cost} 🪙`}
        </button>
      `;
      const buyBtn = row.querySelector('button');
      buyBtn.addEventListener('click', () => {
        if (isMax) return;
        if (!canAfford) {
          sound.playError();
          showToast(`Не хватает монет! Нужно ${cost} 🪙 — выиграйте гонку.`);
          return;
        }
        save.coins -= cost;
        save.upgrades[id] = lvl + 1;
        Cfg.persistSave(save);
        sound.playUpgrade();
        showToast(`${def.name} улучшен до Ур. ${lvl + 1}!`);
        focusUpgradeId = id;
        refreshHubUI();
        renderGarage();
      });
      upWrap.appendChild(row);
    }

    // Style tab (Paint, Livery, Spoiler, Rims)
    const stWrap = $('garage-tab-style');
    stWrap.innerHTML = '';

    // Paint colors
    const paintSec = document.createElement('div');
    paintSec.className = 'style-section';
    paintSec.innerHTML = `<div class="field-label">Цвет кузова</div><div class="swatch-grid"></div>`;
    const pGrid = paintSec.querySelector('.swatch-grid');
    for (const p of Cfg.PAINTS) {
      const owned = save.owned.paints.includes(p.id);
      const active = save.appearance.paint === p.id;
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = 'paint-swatch' + (active ? ' active' : '');
      sw.style.background = `linear-gradient(145deg, ${p.hex}, ${p.dark})`;
      sw.title = p.name;
      if (!owned && p.cost > 0) {
        sw.innerHTML = `<span class="swatch-price">${p.cost}🪙</span>`;
      }
      sw.addEventListener('click', () => buyOrSelect('paints', 'paint', p, 'Цвет'));
      pGrid.appendChild(sw);
    }
    stWrap.appendChild(paintSec);

    // Liveries
    stWrap.appendChild(makeChipSection('Ливрея (узор)', Cfg.LIVERIES, 'liveries', 'livery', 'Ливрея'));
    // Spoilers
    stWrap.appendChild(makeChipSection('Спойлер', Cfg.SPOILERS, 'spoilers', 'spoiler', 'Спойлер'));
    // Rims
    stWrap.appendChild(makeChipSection('Диски', Cfg.RIMS, 'rims', 'rim', 'Диски'));
  }

  function makeChipSection(title, items, ownedKey, appKey, label) {
    const sec = document.createElement('div');
    sec.className = 'style-section';
    sec.innerHTML = `<div class="field-label">${title}</div><div class="chip-grid"></div>`;
    const grid = sec.querySelector('.chip-grid');
    for (const item of items) {
      const owned = save.owned[ownedKey].includes(item.id);
      const active = save.appearance[appKey] === item.id;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'style-chip' + (active ? ' active' : '');
      btn.textContent = (!owned && item.cost > 0) ? `${item.name} · ${item.cost}🪙` : item.name;
      btn.addEventListener('click', () => buyOrSelect(ownedKey, appKey, item, label));
      grid.appendChild(btn);
    }
    return sec;
  }

  function buyOrSelect(ownedKey, appKey, item, label) {
    const owned = save.owned[ownedKey].includes(item.id);
    if (!owned && item.cost > 0) {
      if (save.coins < item.cost) {
        sound.playError();
        showToast(`Нужно ${item.cost} 🪙 для покупки`);
        return;
      }
      save.coins -= item.cost;
      save.owned[ownedKey].push(item.id);
      sound.playUpgrade();
      showToast(`${label}: «${item.name}» куплено!`);
    } else {
      sound.playClick();
    }
    save.appearance[appKey] = item.id;
    Cfg.persistSave(save);
    refreshHubUI();
    renderGarage();
  }

  // ---- Wi-Fi Multiplayer Modal ----
  function openWifiModal() {
    $('wifi-error').classList.add('hidden');
    net.connect({ name: save.playerName || 'Гонщик', appearance: Cfg.buildAppearancePayload(save) });
    net.listRooms();
    updateWifiConnectionUI();
    renderWifiRoom();
    renderRoomsList();
    openModal('modal-wifi');
  }

  function showWifiError(text) {
    const el = $('wifi-error');
    el.textContent = text;
    el.classList.remove('hidden');
    setTimeout(() => el.classList.add('hidden'), 4000);
  }

  function updateWifiConnectionUI() {
    const badge = $('wifi-conn-badge');
    const st = $('wifi-status-text');
    const lanBox = $('wifi-lan-box');
    const lanUrls = $('wifi-lan-urls');

    if (net.mode === 'ws' && net.connected) {
      badge.className = 'conn-badge online';
      badge.textContent = 'Wi-Fi сервер онлайн';
      st.textContent = 'Подключено к локальному игровому серверу';
      $('dock-wifi-sub').textContent = 'Онлайн LAN';
      if (net.lanUrls && net.lanUrls.length) {
        lanBox.classList.remove('hidden');
        lanUrls.innerHTML = net.lanUrls.map((u) => `<span class="lan-url-chip">${escapeHtml(u)}</span>`).join('');
      } else {
        lanBox.classList.add('hidden');
      }
    } else if (net.mode === 'local') {
      badge.className = 'conn-badge local';
      badge.textContent = 'Локальный режим';
      st.textContent = 'Без Node-сервера: мультиплеер между вкладками браузера';
      $('dock-wifi-sub').textContent = 'Вкладки / боты';
      lanBox.classList.add('hidden');
    } else {
      badge.className = 'conn-badge';
      badge.textContent = 'Оффлайн';
      st.textContent = 'Запустите node server.js для игры по Wi-Fi';
      $('dock-wifi-sub').textContent = 'Мультиплеер';
      lanBox.classList.add('hidden');
    }
  }

  function renderRoomsList() {
    const list = $('wifi-rooms-list');
    if (!net.rooms || net.rooms.length === 0) {
      list.innerHTML = '<div class="empty-state">Пока нет открытых комнат. Нажмите «Создать комнату»!</div>';
      return;
    }
    list.innerHTML = '';
    for (const r of net.rooms) {
      const tr = Tracks.getTrack(r.trackId);
      const row = document.createElement('div');
      row.className = 'room-item';
      row.innerHTML = `
        <div>
          <strong>${escapeHtml(r.hostName)}</strong> · <span class="tabular">${escapeHtml(r.code)}</span>
          <div style="font-size:12px;color:var(--muted)">${escapeHtml(tr.name)} · ${r.laps} кр. · ${r.playerCount}/${r.maxPlayers} игроков</div>
        </div>
        <button type="button" class="btn btn-secondary">Войти</button>
      `;
      row.querySelector('button').addEventListener('click', () => {
        sound.playClick();
        net.joinRoom(r.code);
      });
      list.appendChild(row);
    }
  }

  function renderWifiRoom() {
    const inRoom = !!net.currentRoom;
    $('wifi-browser-view').classList.toggle('hidden', inRoom);
    $('wifi-room-view').classList.toggle('hidden', !inRoom);
    if (!inRoom) return;

    const room = net.currentRoom;
    const tr = Tracks.getTrack(room.trackId);
    $('room-code-display').textContent = room.code;
    $('room-track-label').textContent = `${tr.name} · ${room.laps} круга`;
    $('room-count-label').textContent = `${room.players.length} / 10 (+ ${10 - room.players.length} ботов)`;

    const list = $('room-players-list');
    list.innerHTML = '';
    for (const p of room.players) {
      const row = document.createElement('div');
      row.className = 'room-player-row';
      const col = (p.appearance && p.appearance.color) || '#ef4444';
      row.innerHTML = `
        <div><span class="player-dot" style="background:${col}"></span><strong>${escapeHtml(p.name)}</strong>${p.id === net.myId ? ' (Вы)' : ''}</div>
        <span style="font-size:12px;color:${p.isHost ? '#fde047' : '#6ee7b7'};font-weight:700">${p.isHost ? 'Хост' : 'Готов'}</span>
      `;
      list.appendChild(row);
    }

    const startBtn = $('btn-wifi-start');
    if (net.isHost()) {
      startBtn.disabled = false;
      startBtn.textContent = 'Начать гонку!';
    } else {
      startBtn.disabled = true;
      startBtn.textContent = 'Ожидание хоста...';
    }
  }

  $('dock-wifi').addEventListener('click', () => {
    sound.unlock();
    sound.playClick();
    openWifiModal();
  });

  $('btn-create-room').addEventListener('click', () => {
    sound.playClick();
    net.createRoom(currentTrack.id, selectedLaps);
  });

  $('btn-join-room').addEventListener('click', () => {
    sound.playClick();
    const code = $('input-room-code').value.trim().toUpperCase();
    if (!code) {
      showWifiError('Введите код комнаты');
      return;
    }
    net.joinRoom(code);
  });

  $('btn-refresh-rooms').addEventListener('click', () => {
    sound.playClick();
    net.listRooms();
  });

  $('btn-leave-room').addEventListener('click', () => {
    sound.playClick();
    net.leaveRoom();
  });

  $('btn-wifi-start').addEventListener('click', () => {
    sound.playClick();
    net.startRace();
  });

  // ---- Interactive First-Time Tutorial ----
  const TUTORIAL_STEPS = [
    {
      icon: '🏁',
      title: 'Добро пожаловать в APEX RACE!',
      desc: 'Гоняй на красивой трассе с 10 участниками, зарабатывай монеты, улучшай машину и соревнуйся с друзьями по Wi-Fi!'
    },
    {
      icon: '👆',
      title: 'Нажми на гоночную трассу',
      desc: 'На главном экране просто нажми прямо на асфальт гоночной трассы — откроется окошко «Начать игру?», где можно выбрать режим и количество кругов.'
    },
    {
      icon: '⚙️',
      title: 'Улучшай свою машину',
      desc: 'Внизу есть кнопки улучшений: Двигатель (скорость), Турбо (разгон), Шины (управление), Нитро, а также Цвет, ливрея, спойлер и диски. У тебя уже есть 500 монет!'
    },
    {
      icon: '🎮',
      title: 'Wi-Fi или боты + Управление',
      desc: 'Выбирай игру с 9 ботами (10 игроков) или по Wi-Fi. Когда начнётся гонка, внизу появятся кнопки Влево, Вправо, Вперёд, Назад и Нитро (работают и клавиши WASD / стрелки).',
      keys: ['▲ Вперёд / W', '▼ Назад / S', '◀ Влево / A', '▶ Вправо / D', '⚡ Нитро / Space']
    }
  ];
  let tutStep = 0;

  function openTutorial() {
    tutStep = 0;
    renderTutorial();
    openModal('modal-tutorial');
  }

  function renderTutorial() {
    const s = TUTORIAL_STEPS[tutStep];
    $('tut-visual').textContent = s.icon;
    $('tut-title').textContent = s.title;
    $('tut-desc').innerHTML = escapeHtml(s.desc) + (s.keys
      ? `<div class="tut-keys-preview">${s.keys.map((k) => `<span class="tut-key-chip">${k}</span>`).join('')}</div>`
      : '');
    $('tut-dots').innerHTML = TUTORIAL_STEPS.map((_, i) => `<span class="tut-dot${i === tutStep ? ' active' : ''}"></span>`).join('');
    $('btn-tut-prev').style.visibility = tutStep === 0 ? 'hidden' : 'visible';
    $('btn-tut-next').textContent = tutStep === TUTORIAL_STEPS.length - 1 ? 'Поехали!' : 'Далее';
  }

  function finishTutorial() {
    Cfg.setTutorialDone(true);
    $('modal-tutorial').classList.add('hidden');
  }

  $('btn-tutorial').addEventListener('click', () => {
    sound.playClick();
    openTutorial();
  });
  $('btn-tut-skip').addEventListener('click', () => {
    sound.playClick();
    finishTutorial();
  });
  $('btn-tut-prev').addEventListener('click', () => {
    sound.playClick();
    if (tutStep > 0) { tutStep--; renderTutorial(); }
  });
  $('btn-tut-next').addEventListener('click', () => {
    sound.playClick();
    if (tutStep < TUTORIAL_STEPS.length - 1) {
      tutStep++;
      renderTutorial();
    } else {
      finishTutorial();
    }
  });

  // ---- Sound Toggle ----
  function toggleSound() {
    save.soundEnabled = !(save.soundEnabled !== false);
    sound.setEnabled(save.soundEnabled);
    Cfg.persistSave(save);
    refreshHubUI();
    if (save.soundEnabled) sound.playClick();
  }
  $('btn-sound').addEventListener('click', toggleSound);
  $('btn-race-sound').addEventListener('click', toggleSound);

  // ---- Pause & Results Buttons ----
  $('btn-pause').addEventListener('click', () => {
    if (gameState !== 'racing' && gameState !== 'countdown') return;
    sound.playClick();
    sound.stopContinuous();
    gameState = 'paused';
    openModal('modal-pause');
  });

  $('btn-resume').addEventListener('click', () => {
    sound.playClick();
    $('modal-pause').classList.add('hidden');
    gameState = countdownStage < 4 ? 'countdown' : 'racing';
    lastFrameTime = performance.now();
  });

  $('btn-restart-race').addEventListener('click', () => {
    sound.playClick();
    closeAllModals();
    startRace({ multiplayer: false });
  });

  $('btn-exit-hub').addEventListener('click', () => {
    sound.playClick();
    if (net.currentRoom) net.leaveRoom();
    exitToHub();
  });

  $('btn-res-hub').addEventListener('click', () => {
    sound.playClick();
    if (net.currentRoom && net.isHost()) net.backToLobby();
    exitToHub();
  });

  $('btn-res-garage').addEventListener('click', () => {
    sound.playClick();
    exitToHub();
    openGarage('upgrades');
  });

  $('btn-res-again').addEventListener('click', () => {
    sound.playClick();
    closeAllModals();
    startRace({ multiplayer: false });
  });

  // ---- Keyboard Controls ----
  const keyMap = {
    ArrowUp: 'up', KeyW: 'up',
    ArrowDown: 'down', KeyS: 'down',
    ArrowLeft: 'left', KeyA: 'left',
    ArrowRight: 'right', KeyD: 'right',
    Space: 'nitro', ShiftLeft: 'nitro', ShiftRight: 'nitro'
  };

  window.addEventListener('keydown', (ev) => {
    if (ev.target && ev.target.tagName === 'INPUT') return;
    if (ev.code === 'Escape') {
      if (gameState === 'racing' || gameState === 'countdown') {
        sound.stopContinuous();
        gameState = 'paused';
        openModal('modal-pause');
      } else if (gameState === 'paused') {
        $('modal-pause').classList.add('hidden');
        gameState = countdownStage < 4 ? 'countdown' : 'racing';
        lastFrameTime = performance.now();
      } else {
        closeAllModals();
      }
      return;
    }
    if (ev.code === 'KeyR' && gameState === 'racing') {
      const me = getPlayerCar();
      if (me) {
        const p = Tracks.sampleAt(currentTrack, me.s);
        me.x = p.x; me.y = p.y; me.angle = p.angle; me.vx = 0; me.vy = 0; me.speed = 0;
        showToast('Машина возвращена на трассу');
      }
      return;
    }
    const action = keyMap[ev.code];
    if (action) {
      ev.preventDefault();
      keyInput[action] = true;
      syncInput();
      const btn = $('ctrl-' + action);
      if (btn) btn.classList.add('pressed');
    }
  });

  window.addEventListener('keyup', (ev) => {
    const action = keyMap[ev.code];
    if (action) {
      keyInput[action] = false;
      syncInput();
      const btn = $('ctrl-' + action);
      if (btn) btn.classList.remove('pressed');
    }
  });

  window.addEventListener('blur', () => {
    Object.keys(keyInput).forEach((k) => { keyInput[k] = false; });
    Object.keys(btnInput).forEach((k) => { btnInput[k] = false; });
    syncInput();
    document.querySelectorAll('.ctrl-btn.pressed').forEach((el) => el.classList.remove('pressed'));
  });

  // ---- On-screen Touch & Mouse Controls (multi-touch safe!) ----
  function bindControlButton(id, action) {
    const btn = $(id);
    if (!btn) return;
    const activePointers = new Set();

    const press = (ev) => {
      ev.preventDefault();
      sound.unlock();
      activePointers.add(ev.pointerId);
      btnInput[action] = true;
      syncInput();
      btn.classList.add('pressed');
      try { btn.setPointerCapture(ev.pointerId); } catch (_) {}
    };

    const release = (ev) => {
      activePointers.delete(ev.pointerId);
      if (activePointers.size === 0) {
        btnInput[action] = false;
        syncInput();
        btn.classList.remove('pressed');
      }
    };

    btn.addEventListener('pointerdown', press);
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);
  }

  bindControlButton('ctrl-left', 'left');
  bindControlButton('ctrl-right', 'right');
  bindControlButton('ctrl-up', 'up');
  bindControlButton('ctrl-down', 'down');
  bindControlButton('ctrl-nitro', 'nitro');

  // ---- Initialize ----
  renderTrackTabs();
  spawnAttractCars();
  refreshHubUI();
  net.connect({ name: save.playerName || 'Гонщик', appearance: Cfg.buildAppearancePayload(save) });

  // Snap camera immediately on first load
  const initCam = computeHubCameraTarget();
  cam.x = initCam.x;
  cam.y = initCam.y;
  cam.zoom = initCam.zoom;

  // Show interactive tutorial automatically on first launch!
  if (!Cfg.isTutorialDone()) {
    openTutorial();
  }

  requestAnimationFrame(tick);
})();
