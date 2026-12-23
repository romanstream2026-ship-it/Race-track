// Smooth closed Catmull-Rom track definitions and geometric helpers.
(function (root) {
  'use strict';

  const TRACK_DEFS = [
    {
      id: 'sunny',
      name: 'Солнечный круг',
      subtitle: 'Классический Гран-При',
      theme: 'day',
      worldW: 2800,
      worldH: 1900,
      halfWidth: 96,
      kerbWidth: 16,
      runoffWidth: 92,
      lapsDefault: 3,
      // Smooth clockwise loop with fast straight, chicane, hairpin, and sweeping S-curves
      controlPoints: [
        [980, 1460],
        [1540, 1460],
        [2080, 1430],
        [2400, 1210],
        [2360, 820],
        [2020, 620],
        [1820, 390],
        [1360, 350],
        [1100, 580],
        [820, 440],
        [430, 580],
        [360, 990],
        [520, 1340]
      ],
      palette: {
        grassA: '#3d8b4b',
        grassB: '#357b42',
        grassEdge: '#2c6837',
        runoff: '#d6c198',
        runoffEdge: '#bfa77b',
        asphalt: '#343942',
        asphaltDark: '#262b33',
        rubber: 'rgba(18, 20, 26, 0.24)',
        kerbA: '#df2f38',
        kerbB: '#f7f7f5',
        line: '#f2f4f7',
        wall: '#e6eaef',
        wallShade: '#9aa5b1',
        treeA: '#236932',
        treeB: '#2f8241',
        treeHi: '#4fa359',
        roofA: '#d9453a',
        roofB: '#f2f4f8',
        shadow: 'rgba(14, 30, 18, 0.30)'
      },
      grandstands: [
        { s: 0.04, side: 1, len: 290, offset: 158 },
        { s: 0.14, side: 1, len: 210, offset: 160 },
        { s: 0.42, side: -1, len: 220, offset: 156 }
      ],
      pitSide: -1,
      lightPosts: false
    },
    {
      id: 'canyon',
      name: 'Каньон скорости',
      subtitle: 'Закат в пустыне',
      theme: 'sunset',
      worldW: 2900,
      worldH: 1960,
      halfWidth: 94,
      kerbWidth: 16,
      runoffWidth: 96,
      lapsDefault: 3,
      controlPoints: [
        [980, 1520],
        [1720, 1520],
        [2320, 1380],
        [2510, 960],
        [2160, 690],
        [2300, 390],
        [1760, 300],
        [1340, 560],
        [980, 340],
        [450, 460],
        [360, 880],
        [680, 1110],
        [440, 1390]
      ],
      palette: {
        grassA: '#d38a55',
        grassB: '#c57c49',
        grassEdge: '#a96236',
        runoff: '#e2bc86',
        runoffEdge: '#c89e64',
        asphalt: '#363235',
        asphaltDark: '#262326',
        rubber: 'rgba(18, 14, 16, 0.25)',
        kerbA: '#ea580c',
        kerbB: '#fef3c7',
        line: '#fffbeb',
        wall: '#e7e0d4',
        wallShade: '#9c8f7d',
        treeA: '#507d3a',
        treeB: '#669948',
        treeHi: '#85b35e',
        roofA: '#c2410c',
        roofB: '#fef3c7',
        shadow: 'rgba(65, 28, 12, 0.30)'
      },
      grandstands: [
        { s: 0.05, side: 1, len: 300, offset: 158 },
        { s: 0.31, side: 1, len: 210, offset: 162 },
        { s: 0.72, side: -1, len: 220, offset: 158 }
      ],
      pitSide: -1,
      lightPosts: false
    },
    {
      id: 'night',
      name: 'Ночной Гран-При',
      subtitle: 'Городской прожектор',
      theme: 'night',
      worldW: 2860,
      worldH: 1920,
      halfWidth: 94,
      kerbWidth: 16,
      runoffWidth: 84,
      lapsDefault: 3,
      controlPoints: [
        [960, 1490],
        [1640, 1490],
        [2260, 1430],
        [2470, 1080],
        [2320, 620],
        [1920, 410],
        [1520, 560],
        [1240, 350],
        [760, 390],
        [430, 640],
        [420, 1080],
        [660, 1340]
      ],
      palette: {
        grassA: '#1d2836',
        grassB: '#18222e',
        grassEdge: '#101822',
        runoff: '#2e3847',
        runoffEdge: '#232b38',
        asphalt: '#2a303c',
        asphaltDark: '#1c212b',
        rubber: 'rgba(8, 10, 14, 0.36)',
        kerbA: '#ff3b47',
        kerbB: '#eef2f6',
        line: '#f8fafc',
        wall: '#9aa7b8',
        wallShade: '#4a5568',
        treeA: '#16382b',
        treeB: '#1e4d3a',
        treeHi: '#2c6e53',
        roofA: '#e11d48',
        roofB: '#334155',
        shadow: 'rgba(4, 8, 16, 0.52)'
      },
      grandstands: [
        { s: 0.04, side: 1, len: 310, offset: 156 },
        { s: 0.16, side: 1, len: 220, offset: 156 },
        { s: 0.52, side: 1, len: 240, offset: 158 }
      ],
      pitSide: -1,
      lightPosts: true
    }
  ];

  function catmullRom(p0, p1, p2, p3, t) {
    const t2 = t * t;
    const t3 = t2 * t;
    return [
      0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
      0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
    ];
  }

  function seededRand(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function buildTrack(def) {
    const cps = def.controlPoints;
    const n = cps.length;
    const denseCount = n * 28;
    const raw = [];
    for (let i = 0; i < denseCount; i++) {
      const f = (i / denseCount) * n;
      const idx = Math.floor(f) % n;
      const t = f - Math.floor(f);
      const p0 = cps[(idx - 1 + n) % n];
      const p1 = cps[idx];
      const p2 = cps[(idx + 1) % n];
      const p3 = cps[(idx + 2) % n];
      raw.push(catmullRom(p0, p1, p2, p3, t));
    }

    // Arc length parameterization for evenly spaced track samples
    const cumLen = [0];
    let totalLen = 0;
    for (let i = 1; i <= denseCount; i++) {
      const a = raw[i - 1];
      const b = raw[i % denseCount];
      totalLen += Math.hypot(b[0] - a[0], b[1] - a[1]);
      cumLen.push(totalLen);
    }

    const sampleCount = 280;
    const points = [];
    let rawIdx = 0;
    for (let i = 0; i < sampleCount; i++) {
      const target = (i / sampleCount) * totalLen;
      while (rawIdx < denseCount - 1 && cumLen[rawIdx + 1] < target) rawIdx++;
      const l0 = cumLen[rawIdx];
      const l1 = cumLen[rawIdx + 1];
      const frac = l1 > l0 ? (target - l0) / (l1 - l0) : 0;
      const a = raw[rawIdx];
      const b = raw[(rawIdx + 1) % denseCount];
      points.push({
        x: a[0] + (b[0] - a[0]) * frac,
        y: a[1] + (b[1] - a[1]) * frac,
        s: i / sampleCount,
        tx: 1,
        ty: 0,
        nx: 0,
        ny: 1,
        angle: 0,
        curvature: 0
      });
    }

    // Compute tangents, normals (pointing right of travel), and curvature
    for (let i = 0; i < sampleCount; i++) {
      const prev = points[(i - 1 + sampleCount) % sampleCount];
      const next = points[(i + 1) % sampleCount];
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      const p = points[i];
      p.tx = dx / len;
      p.ty = dy / len;
      p.nx = -p.ty;
      p.ny = p.tx;
      p.angle = Math.atan2(p.ty, p.tx);
    }

    for (let i = 0; i < sampleCount; i++) {
      const prev = points[(i - 4 + sampleCount) % sampleCount];
      const next = points[(i + 4) % sampleCount];
      let dAng = next.angle - prev.angle;
      while (dAng > Math.PI) dAng -= Math.PI * 2;
      while (dAng < -Math.PI) dAng += Math.PI * 2;
      points[i].curvature = dAng;
    }

    // Compute bounds
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }

    const track = {
      ...def,
      points,
      sampleCount,
      totalLen,
      barrierDist: def.halfWidth + def.kerbWidth + def.runoffWidth,
      bounds: {
        minX: minX - 240,
        minY: minY - 240,
        maxX: maxX + 240,
        maxY: maxY + 240,
        cx: (minX + maxX) / 2,
        cy: (minY + maxY) / 2
      },
      trees: [],
      lightPoles: []
    };

    // Place decorative trees / cacti / rocks well outside track & grandstands
    const rand = seededRand(def.id === 'sunny' ? 42 : def.id === 'canyon' ? 1337 : 9001);
    const minClear = track.barrierDist + 56;
    const gsBoxes = (def.grandstands || []).map((g) => {
      const p = sampleAt(track, g.s);
      return {
        x: p.x + p.nx * g.side * g.offset,
        y: p.y + p.ny * g.side * g.offset,
        r: g.len * 0.65
      };
    });
    const pitP = sampleAt(track, 0.055);
    const pitSide = def.pitSide || -1;
    const pitOffset = track.barrierDist + 56;
    gsBoxes.push({
      x: pitP.x + pitP.nx * pitSide * pitOffset,
      y: pitP.y + pitP.ny * pitSide * pitOffset,
      r: 235
    });

    for (let attempt = 0; attempt < 900 && track.trees.length < 130; attempt++) {
      const x = 60 + rand() * (def.worldW - 120);
      const y = 60 + rand() * (def.worldH - 120);
      const cl = findClosest(track, x, y, -1);
      if (cl.dist < minClear) continue;
      let bad = false;
      for (const gb of gsBoxes) {
        if (Math.hypot(x - gb.x, y - gb.y) < gb.r) {
          bad = true;
          break;
        }
      }
      if (bad) continue;
      const pondDx = (x - (track.bounds.cx - 80)) / 160;
      const pondDy = (y - (track.bounds.cy - 20)) / 104;
      if (pondDx * pondDx + pondDy * pondDy < 1.0) continue;
      for (const t of track.trees) {
        if (Math.hypot(x - t.x, y - t.y) < 58) {
          bad = true;
          break;
        }
      }
      if (bad) continue;
      track.trees.push({
        x,
        y,
        r: 20 + rand() * 19,
        kind: def.theme === 'sunset' ? (rand() < 0.55 ? 'rock' : 'bush') : (rand() < 0.72 ? 'tree' : 'pine'),
        rot: rand() * Math.PI * 2,
        tint: rand()
      });
    }

    // Add floodlights for night track
    if (def.lightPosts) {
      for (let i = 0; i < sampleCount; i += 14) {
        const p = points[i];
        const side = (i / 14) % 2 === 0 ? 1 : -1;
        const d = def.halfWidth + def.kerbWidth + 28;
        track.lightPoles.push({
          x: p.x + p.nx * side * d,
          y: p.y + p.ny * side * d,
          tx: p.x,
          ty: p.y
        });
      }
    }

    return track;
  }

  function sampleAt(track, sNorm) {
    const n = track.sampleCount;
    let s = sNorm % 1;
    if (s < 0) s += 1;
    const f = s * n;
    const i0 = Math.floor(f) % n;
    const i1 = (i0 + 1) % n;
    const t = f - Math.floor(f);
    const a = track.points[i0];
    const b = track.points[i1];
    const tx = a.tx + (b.tx - a.tx) * t;
    const ty = a.ty + (b.ty - a.ty) * t;
    const tLen = Math.hypot(tx, ty) || 1;
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      tx: tx / tLen,
      ty: ty / tLen,
      nx: -ty / tLen,
      ny: tx / tLen,
      angle: Math.atan2(ty, tx),
      curvature: a.curvature + (b.curvature - a.curvature) * t,
      s
    };
  }

  function findClosest(track, x, y, hintIdx) {
    const pts = track.points;
    const n = pts.length;
    let bestIdx = 0;
    let bestD2 = Infinity;

    if (hintIdx >= 0 && hintIdx < n) {
      const windowSize = 18;
      for (let off = -windowSize; off <= windowSize; off++) {
        const i = (hintIdx + off + n) % n;
        const dx = x - pts[i].x;
        const dy = y - pts[i].y;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = i;
        }
      }
      // Fallback to full scan if car somehow teleported far from hint
      if (bestD2 > 220 * 220) {
        for (let i = 0; i < n; i++) {
          const dx = x - pts[i].x;
          const dy = y - pts[i].y;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestIdx = i;
          }
        }
      }
    } else {
      for (let i = 0; i < n; i++) {
        const dx = x - pts[i].x;
        const dy = y - pts[i].y;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = i;
        }
      }
    }

    const p = pts[bestIdx];
    const rx = x - p.x;
    const ry = y - p.y;
    const signedDist = rx * p.nx + ry * p.ny;
    const dist = Math.sqrt(bestD2);
    return {
      idx: bestIdx,
      point: p,
      s: p.s,
      dist,
      signedDist
    };
  }

  function getGridSlot(track, slotIndex) {
    // 2 columns x 5 rows staggered cleanly behind start/finish line (s = 0)
    const row = Math.floor(slotIndex / 2);
    const col = slotIndex % 2;
    const distBehind = 46 + row * 56 + col * 20;
    const s = 1 - (distBehind / track.totalLen);
    const p = sampleAt(track, s);
    const lateral = col === 0 ? -32 : 32;
    return {
      x: p.x + p.nx * lateral,
      y: p.y + p.ny * lateral,
      angle: p.angle,
      s: p.s
    };
  }

  const BUILT_TRACKS = TRACK_DEFS.map(buildTrack);
  const TRACK_MAP = {};
  for (const t of BUILT_TRACKS) TRACK_MAP[t.id] = t;

  root.RaceTracks = {
    TRACKS: BUILT_TRACKS,
    getTrack(id) {
      return TRACK_MAP[id] || BUILT_TRACKS[0];
    },
    sampleAt,
    findClosest,
    getGridSlot
  };
})(typeof window !== 'undefined' ? window : globalThis);
