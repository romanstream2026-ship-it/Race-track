// Configuration, upgrades, car customization, bot roster, and save helpers.
(function (root) {
  'use strict';

  const SAVE_KEY = 'race_track_apex_save_v1';
  const TUTORIAL_KEY = 'race_track_apex_tutorial_done_v1';

  const UPGRADES = {
    engine: {
      id: 'engine',
      name: 'Двигатель',
      stat: 'Скорость',
      icon: '⚙️',
      maxLevel: 5,
      costs: [0, 120, 260, 480, 780],
      values: [315, 345, 376, 408, 442], // px/s top speed (~180..255 km/h display)
      desc: 'Увеличивает максимальную скорость на прямых'
    },
    turbo: {
      id: 'turbo',
      name: 'Турбо',
      stat: 'Разгон',
      icon: '🔥',
      maxLevel: 5,
      costs: [0, 110, 240, 440, 720],
      values: [290, 332, 374, 418, 466], // acceleration px/s^2
      desc: 'Быстрее стартует и разгоняется после поворотов'
    },
    tires: {
      id: 'tires',
      name: 'Шины',
      stat: 'Управление',
      icon: '🛞',
      maxLevel: 5,
      costs: [0, 100, 220, 400, 660],
      values: [1.0, 1.12, 1.24, 1.37, 1.5], // grip & turn factor
      desc: 'Лучше держит трассу в поворотах и на обочине'
    },
    brakes: {
      id: 'brakes',
      name: 'Тормоза',
      stat: 'Торможение',
      icon: '🛑',
      maxLevel: 5,
      costs: [0, 90, 190, 340, 560],
      values: [340, 405, 470, 535, 610], // braking deceleration
      desc: 'Позволяет тормозить позже перед крутыми виражами'
    },
    nitro: {
      id: 'nitro',
      name: 'Нитро',
      stat: 'Ускоритель',
      icon: '⚡',
      maxLevel: 5,
      costs: [0, 130, 270, 490, 800],
      values: [1.0, 1.18, 1.36, 1.55, 1.75], // boost duration/power factor
      desc: 'Мощнее рывок и быстрее перезарядка баллона'
    }
  };

  const UPGRADE_ORDER = ['engine', 'turbo', 'tires', 'brakes', 'nitro'];

  const PAINTS = [
    { id: 'red', name: 'Гоночный красный', hex: '#e12d39', dark: '#9b1c24', cost: 0 },
    { id: 'orange', name: 'Папайя', hex: '#f97316', dark: '#b44708', cost: 0 },
    { id: 'blue', name: 'Кобальт', hex: '#2563eb', dark: '#173e9e', cost: 0 },
    { id: 'yellow', name: 'Солнечный', hex: '#facc15', dark: '#b48706', cost: 0 },
    { id: 'emerald', name: 'Британский зелёный', hex: '#10b981', dark: '#066d4c', cost: 80 },
    { id: 'cyan', name: 'Небесный', hex: '#06b6d4', dark: '#087085', cost: 80 },
    { id: 'white', name: 'Жемчужно-белый', hex: '#f4f6f8', dark: '#a9b4c2', cost: 100 },
    { id: 'obsidian', name: 'Графит', hex: '#2d3748', dark: '#111827', cost: 120 },
    { id: 'burgundy', name: 'Бордовый', hex: '#9f1239', dark: '#5e0820', cost: 150 },
    { id: 'silver', name: 'Серебряная стрела', hex: '#cbd5e1', dark: '#64748b', cost: 180 }
  ];

  const LIVERIES = [
    { id: 'stripes', name: 'Две полосы', cost: 0 },
    { id: 'none', name: 'Чистый кузов', cost: 0 },
    { id: 'center', name: 'Центральная линия', cost: 60 },
    { id: 'arrow', name: 'Стрела скорости', cost: 110 },
    { id: 'check', name: 'Шахматный акцент', cost: 150 }
  ];

  const SPOILERS = [
    { id: 'none', name: 'Без крыла', cost: 0 },
    { id: 'sport', name: 'Спорт', cost: 90 },
    { id: 'gt', name: 'GT Крыло', cost: 190 }
  ];

  const RIMS = [
    { id: 'silver', name: 'Серебро', hex: '#dce3ec', cost: 0 },
    { id: 'gold', name: 'Золото', hex: '#f5b82e', cost: 80 },
    { id: 'dark', name: 'Карбон', hex: '#374151', cost: 80 },
    { id: 'white', name: 'Белые', hex: '#ffffff', cost: 100 }
  ];

  const RACE_REWARDS = [520, 380, 290, 220, 175, 140, 110, 85, 65, 50];

  const BOT_ROSTER = [
    { name: 'Макс', number: 1, color: '#1d4ed8', dark: '#102d8a', livery: 'stripes', spoiler: 'gt', rim: '#f5b82e', skill: 0.99 },
    { name: 'Алина', number: 7, color: '#f97316', dark: '#b44708', livery: 'arrow', spoiler: 'sport', rim: '#ffffff', skill: 0.95 },
    { name: 'Артём', number: 12, color: '#10b981', dark: '#066d4c', livery: 'center', spoiler: 'gt', rim: '#dce3ec', skill: 0.92 },
    { name: 'Диана', number: 16, color: '#f4f6f8', dark: '#94a3b8', livery: 'stripes', spoiler: 'sport', rim: '#374151', skill: 0.89 },
    { name: 'Игорь', number: 23, color: '#facc15', dark: '#b48706', livery: 'check', spoiler: 'gt', rim: '#374151', skill: 0.86 },
    { name: 'Кира', number: 34, color: '#06b6d4', dark: '#087085', livery: 'arrow', spoiler: 'sport', rim: '#ffffff', skill: 0.83 },
    { name: 'Лёша', number: 44, color: '#2d3748', dark: '#111827', livery: 'center', spoiler: 'gt', rim: '#f5b82e', skill: 0.80 },
    { name: 'Соня', number: 55, color: '#9f1239', dark: '#5e0820', livery: 'stripes', spoiler: 'none', rim: '#dce3ec', skill: 0.77 },
    { name: 'Рома', number: 77, color: '#cbd5e1', dark: '#64748b', livery: 'check', spoiler: 'sport', rim: '#374151', skill: 0.74 },
    { name: 'Даня', number: 88, color: '#0ea5e9', dark: '#0369a1', livery: 'none', spoiler: 'sport', rim: '#f5b82e', skill: 0.72 }
  ];

  function createDefaultSave() {
    return {
      playerName: 'Гонщик',
      playerNumber: 9,
      coins: 500,
      wins: 0,
      races: 0,
      bestTimes: {},
      selectedTrack: 'sunny',
      laps: 3,
      soundEnabled: true,
      upgrades: {
        engine: 1,
        turbo: 1,
        tires: 1,
        brakes: 1,
        nitro: 1
      },
      appearance: {
        paint: 'red',
        livery: 'stripes',
        spoiler: 'sport',
        rim: 'silver'
      },
      owned: {
        paints: ['red', 'orange', 'blue', 'yellow'],
        liveries: ['stripes', 'none'],
        spoilers: ['none', 'sport'],
        rims: ['silver']
      }
    };
  }

  function loadSave() {
    const def = createDefaultSave();
    try {
      const raw = root.localStorage && root.localStorage.getItem(SAVE_KEY);
      if (!raw) return def;
      const parsed = JSON.parse(raw);
      return {
        ...def,
        ...parsed,
        upgrades: { ...def.upgrades, ...(parsed.upgrades || {}) },
        appearance: { ...def.appearance, ...(parsed.appearance || {}) },
        bestTimes: { ...(parsed.bestTimes || {}) },
        owned: {
          paints: Array.from(new Set([...def.owned.paints, ...((parsed.owned && parsed.owned.paints) || [])])),
          liveries: Array.from(new Set([...def.owned.liveries, ...((parsed.owned && parsed.owned.liveries) || [])])),
          spoilers: Array.from(new Set([...def.owned.spoilers, ...((parsed.owned && parsed.owned.spoilers) || [])])),
          rims: Array.from(new Set([...def.owned.rims, ...((parsed.owned && parsed.owned.rims) || [])]))
        }
      };
    } catch (_) {
      return def;
    }
  }

  function persistSave(save) {
    try {
      if (root.localStorage) {
        root.localStorage.setItem(SAVE_KEY, JSON.stringify(save));
      }
    } catch (_) {
      // Ignore quota / privacy mode failures
    }
  }

  function isTutorialDone() {
    try {
      return root.localStorage && root.localStorage.getItem(TUTORIAL_KEY) === '1';
    } catch (_) {
      return false;
    }
  }

  function setTutorialDone(done) {
    try {
      if (root.localStorage) {
        if (done) root.localStorage.setItem(TUTORIAL_KEY, '1');
        else root.localStorage.removeItem(TUTORIAL_KEY);
      }
    } catch (_) {
      // ignore
    }
  }

  function getPaint(id) {
    return PAINTS.find((p) => p.id === id) || PAINTS[0];
  }

  function getRim(id) {
    return RIMS.find((r) => r.id === id) || RIMS[0];
  }

  function getCarStats(upgrades) {
    const u = upgrades || createDefaultSave().upgrades;
    const eng = Math.max(1, Math.min(5, u.engine || 1));
    const trb = Math.max(1, Math.min(5, u.turbo || 1));
    const tir = Math.max(1, Math.min(5, u.tires || 1));
    const brk = Math.max(1, Math.min(5, u.brakes || 1));
    const nit = Math.max(1, Math.min(5, u.nitro || 1));
    return {
      maxSpeed: UPGRADES.engine.values[eng - 1],
      accel: UPGRADES.turbo.values[trb - 1],
      grip: UPGRADES.tires.values[tir - 1],
      brake: UPGRADES.brakes.values[brk - 1],
      nitroFactor: UPGRADES.nitro.values[nit - 1],
      powerScore: Math.round(((eng + trb + tir + brk + nit) / 25) * 100)
    };
  }

  function buildAppearancePayload(save) {
    const paint = getPaint(save.appearance.paint);
    const rim = getRim(save.appearance.rim);
    return {
      color: paint.hex,
      dark: paint.dark,
      livery: save.appearance.livery,
      spoiler: save.appearance.spoiler,
      rim: rim.hex,
      number: save.playerNumber || 9,
      engineLevel: save.upgrades.engine || 1,
      turboLevel: save.upgrades.turbo || 1
    };
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00.00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    const ms = Math.floor((sec % 1) * 100);
    return `${m}:${String(s).padStart(2, '0')}.${String(ms).padStart(2, '0')}`;
  }

  root.GameConfig = {
    UPGRADES,
    UPGRADE_ORDER,
    PAINTS,
    LIVERIES,
    SPOILERS,
    RIMS,
    RACE_REWARDS,
    BOT_ROSTER,
    createDefaultSave,
    loadSave,
    persistSave,
    isTutorialDone,
    setTutorialDone,
    getPaint,
    getRim,
    getCarStats,
    buildAppearancePayload,
    formatTime
  };
})(typeof window !== 'undefined' ? window : globalThis);
