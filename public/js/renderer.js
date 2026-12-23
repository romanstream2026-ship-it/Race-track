// High-detail 2.5D top-down track baker, car renderer, VFX, minimap, and garage preview.
(function (root) {
  'use strict';

  function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }

  function traceCenterline(ctx, track) {
    const pts = track.points;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.closePath();
  }

  function createNoisePattern(size, mode) {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const g = c.getContext('2d');
    const img = g.createImageData(size, size);
    const d = img.data;
    let seed = mode === 'asphalt' ? 12345 : 67890;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < d.length; i += 4) {
      const n = rnd();
      if (mode === 'asphalt') {
        const v = n > 0.5 ? 255 : 0;
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
        d[i + 3] = Math.floor(rnd() * 18);
      } else {
        const v = n > 0.5 ? 255 : 0;
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = n > 0.5 ? 200 : 0;
        d[i + 3] = Math.floor(rnd() * 14);
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  class RaceRenderer {
    constructor() {
      this.trackCache = new Map();
      this.asphaltNoise = null;
      this.grassNoise = null;
    }

    _ensureNoise() {
      if (!this.asphaltNoise) {
        this.asphaltNoise = createNoisePattern(128, 'asphalt');
        this.grassNoise = createNoisePattern(128, 'grass');
      }
    }

    getBakedTrack(track) {
      if (this.trackCache.has(track.id)) {
        return this.trackCache.get(track.id);
      }
      this._ensureNoise();
      const canvas = document.createElement('canvas');
      canvas.width = track.worldW;
      canvas.height = track.worldH;
      const ctx = canvas.getContext('2d');
      const pal = track.palette;

      // 1. Transparent baked track layer (seamless mowed stripes are drawn viewport-wide)
      ctx.clearRect(0, 0, track.worldW, track.worldH);

      // Decorative infield pond / motorsport plaza in the center of the loop
      this._drawInfieldFeature(ctx, track, pal);

      // 2. Outer perimeter barrier base shadow
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      const runoffTotal = (track.halfWidth + track.kerbWidth + track.runoffWidth) * 2;
      traceCenterline(ctx, track);
      ctx.strokeStyle = pal.shadow;
      ctx.lineWidth = runoffTotal + 36;
      ctx.stroke();

      // Concrete barrier wall outer ring
      traceCenterline(ctx, track);
      ctx.strokeStyle = pal.wallShade;
      ctx.lineWidth = runoffTotal + 22;
      ctx.stroke();

      traceCenterline(ctx, track);
      ctx.strokeStyle = pal.wall;
      ctx.lineWidth = runoffTotal + 12;
      ctx.stroke();

      // 3. Gravel / sand runoff area
      traceCenterline(ctx, track);
      ctx.strokeStyle = pal.runoffEdge;
      ctx.lineWidth = runoffTotal;
      ctx.stroke();

      traceCenterline(ctx, track);
      ctx.strokeStyle = pal.runoff;
      ctx.lineWidth = runoffTotal - 14;
      ctx.stroke();

      // 4. Inner grass/infield apron right next to kerbs for crisp contrast
      traceCenterline(ctx, track);
      ctx.strokeStyle = pal.grassEdge;
      ctx.lineWidth = (track.halfWidth + track.kerbWidth + 14) * 2;
      ctx.stroke();

      // 5. Tire barrier accent stripes along outer wall on curves
      this._drawTireBarriers(ctx, track, pal);

      // 6. Kerbs (red/white alternating segments along both track edges)
      this._drawKerbs(ctx, track, pal);

      // 7. Asphalt roadbed with edge bevel
      traceCenterline(ctx, track);
      ctx.strokeStyle = pal.asphaltDark;
      ctx.lineWidth = track.halfWidth * 2 + 6;
      ctx.stroke();

      traceCenterline(ctx, track);
      ctx.strokeStyle = pal.asphalt;
      ctx.lineWidth = track.halfWidth * 2;
      ctx.stroke();

      // Subtle asphalt noise clipped strictly to track road
      ctx.save();
      traceCenterline(ctx, track);
      ctx.strokeStyle = ctx.createPattern(this.asphaltNoise, 'repeat');
      ctx.lineWidth = track.halfWidth * 2;
      ctx.stroke();
      ctx.restore();

      // 8. Darker rubberized racing line
      ctx.save();
      traceCenterline(ctx, track);
      ctx.strokeStyle = pal.rubber;
      ctx.lineWidth = track.halfWidth * 0.85;
      ctx.stroke();
      ctx.restore();

      // 9. Crisp painted track edge lines
      this._drawEdgeLine(ctx, track, -track.halfWidth + 5, pal.line, 4);
      this._drawEdgeLine(ctx, track, track.halfWidth - 5, pal.line, 4);

      // Subtle centerline dashes
      ctx.save();
      traceCenterline(ctx, track);
      ctx.setLineDash([28, 34]);
      ctx.strokeStyle = track.theme === 'night' ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();

      // 10. Pit lane building & service strip beside start straight
      this._drawPitLane(ctx, track, pal);

      // 11. Start/Finish checkered line & 10 grid boxes
      this._drawStartFinish(ctx, track);

      // 12. Grandstands packed with animated-style colorful crowd dots
      for (const gs of track.grandstands || []) {
        this._drawGrandstand(ctx, track, gs, pal);
      }

      // 13. Trees / pines / desert boulders
      for (const t of track.trees) {
        this._drawProp(ctx, t, pal);
      }

      // 14. Night track floodlight poles & ground illumination pools
      if (track.lightPoles.length) {
        for (const lp of track.lightPoles) {
          const g = ctx.createRadialGradient(lp.tx, lp.ty, 10, lp.tx, lp.ty, 210);
          g.addColorStop(0, 'rgba(255, 244, 214, 0.24)');
          g.addColorStop(0.55, 'rgba(180, 210, 255, 0.08)');
          g.addColorStop(1, 'rgba(180, 210, 255, 0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(lp.tx, lp.ty, 210, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#64748b';
          ctx.beginPath();
          ctx.arc(lp.x, lp.y, 7, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#fff9db';
          ctx.beginPath();
          ctx.arc(lp.x, lp.y, 4, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      this.trackCache.set(track.id, canvas);
      return canvas;
    }

    drawSeamlessBackground(ctx, track, vw, vh, cam) {
      const pal = track.palette;
      ctx.fillStyle = pal.grassA;
      ctx.fillRect(0, 0, vw, vh);

      // Diagonal mowed grass / desert contour stripes tiled smoothly in world space
      const stripeW = 86;
      const period = stripeW * 2;
      ctx.save();
      ctx.translate(vw / 2, vh / 2);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.x, -cam.y);
      ctx.rotate(-0.28);

      const diag = (Math.max(vw, vh) / Math.max(0.2, cam.zoom)) + 1600;
      const startX = Math.floor((cam.x - diag) / period) * period;
      const endX = cam.x + diag;
      ctx.fillStyle = pal.grassB;
      for (let x = startX; x < endX; x += period) {
        ctx.fillRect(x, cam.y - diag, stripeW, diag * 2);
      }
      ctx.restore();

      // Gentle atmospheric vignette around edges of screen
      const vg = ctx.createRadialGradient(
        vw / 2, vh / 2, Math.min(vw, vh) * 0.34,
        vw / 2, vh / 2, Math.max(vw, vh) * 0.78
      );
      vg.addColorStop(0, 'rgba(255,255,255,0.03)');
      vg.addColorStop(1, track.theme === 'night' ? 'rgba(4,8,16,0.38)' : 'rgba(0,0,0,0.18)');
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, vw, vh);
    }

    _drawInfieldFeature(ctx, track, pal) {
      const cx = track.bounds.cx - 80;
      const cy = track.bounds.cy - 20;
      // Only place infield pond/oasis if far enough from every asphalt point
      const cl = root.RaceTracks.findClosest(track, cx, cy, -1);
      if (cl.dist < track.barrierDist + 110) return;

      ctx.save();
      ctx.translate(cx, cy);
      if (track.theme === 'sunset') {
        // Warm sandstone desert oasis ring
        ctx.fillStyle = 'rgba(120, 62, 24, 0.28)';
        ctx.beginPath();
        ctx.ellipse(6, 8, 128, 76, -0.18, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#c9935f';
        ctx.beginPath();
        ctx.ellipse(0, 0, 122, 70, -0.18, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#38a3a5';
        ctx.beginPath();
        ctx.ellipse(0, 0, 96, 50, -0.18, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
        ctx.beginPath();
        ctx.ellipse(-20, -14, 42, 16, -0.22, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Scenic circuit lagoon pond with stone edge
        ctx.fillStyle = pal.shadow;
        ctx.beginPath();
        ctx.ellipse(6, 8, 138, 80, -0.15, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = track.theme === 'night' ? '#334155' : '#cbd5e1';
        ctx.beginPath();
        ctx.ellipse(0, 0, 132, 74, -0.15, 0, Math.PI * 2);
        ctx.fill();
        const wg = ctx.createRadialGradient(-24, -18, 14, 0, 0, 130);
        if (track.theme === 'night') {
          wg.addColorStop(0, '#1e4a6b');
          wg.addColorStop(1, '#0f2538');
        } else {
          wg.addColorStop(0, '#38bdf8');
          wg.addColorStop(0.7, '#0284c7');
          wg.addColorStop(1, '#0369a1');
        }
        ctx.fillStyle = wg;
        ctx.beginPath();
        ctx.ellipse(0, 0, 118, 62, -0.15, 0, Math.PI * 2);
        ctx.fill();
        // Water shimmer highlights
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.ellipse(-26, -16, 38, 10, -0.18, 0.2, 2.2);
        ctx.stroke();
      }
      ctx.restore();
    }

    _drawEdgeLine(ctx, track, offset, color, width) {
      const pts = track.points;
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const x = p.x + p.nx * offset;
        const y = p.y + p.ny * offset;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    }

    _drawKerbs(ctx, track, pal) {
      const pts = track.points;
      const n = pts.length;
      const innerR = track.halfWidth - 2;
      const outerR = track.halfWidth + track.kerbWidth;
      for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % n];
        // Draw kerbs prominently on corners and subtly on straights
        const isCurve = Math.abs(a.curvature) > 0.09 || Math.abs(b.curvature) > 0.09;
        const color = (i % 2 === 0) ? pal.kerbA : pal.kerbB;
        ctx.fillStyle = isCurve ? color : (i % 2 === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.14)');
        for (const side of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(a.x + a.nx * side * innerR, a.y + a.ny * side * innerR);
          ctx.lineTo(b.x + b.nx * side * innerR, b.y + b.ny * side * innerR);
          ctx.lineTo(b.x + b.nx * side * outerR, b.y + b.ny * side * outerR);
          ctx.lineTo(a.x + a.nx * side * outerR, a.y + a.ny * side * outerR);
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    _drawTireBarriers(ctx, track, pal) {
      const pts = track.points;
      const n = pts.length;
      const d = track.halfWidth + track.kerbWidth + track.runoffWidth + 2;
      for (let i = 0; i < n; i += 2) {
        const p = pts[i];
        if (Math.abs(p.curvature) < 0.22) continue;
        // Outside of corner gets red/white safety tire wall
        const side = p.curvature > 0 ? -1 : 1;
        const x = p.x + p.nx * side * d;
        const y = p.y + p.ny * side * d;
        ctx.fillStyle = (Math.floor(i / 2) % 2 === 0) ? pal.kerbA : pal.kerbB;
        ctx.beginPath();
        ctx.arc(x, y, 8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _drawPitLane(ctx, track, pal) {
      const p0 = root.RaceTracks.sampleAt(track, 0.055);
      const side = track.pitSide || -1;
      const offset = track.barrierDist + 56;
      ctx.save();
      ctx.translate(p0.x + p0.nx * side * offset, p0.y + p0.ny * side * offset);
      ctx.rotate(p0.angle);

      // Garage apron
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      roundRectPath(ctx, -192, -32, 396, 76, 10);
      ctx.fill();

      // Pit lane building roof
      ctx.fillStyle = pal.roofB;
      roundRectPath(ctx, -190, -38, 390, 68, 8);
      ctx.fill();

      // Colored motorsport awning strip
      ctx.fillStyle = pal.roofA;
      roundRectPath(ctx, -190, 12, 390, 18, 4);
      ctx.fill();

      // Rooftop skylight ribs
      ctx.fillStyle = 'rgba(15, 23, 42, 0.14)';
      for (let x = -165; x < 185; x += 48) {
        roundRectPath(ctx, x, -28, 32, 30, 3);
        ctx.fill();
      }

      ctx.restore();
    }

    _drawStartFinish(ctx, track) {
      const p0 = root.RaceTracks.sampleAt(track, 0);
      ctx.save();
      ctx.translate(p0.x, p0.y);
      ctx.rotate(p0.angle);

      const hw = track.halfWidth - 6;
      const cols = 3;
      const rows = 14;
      const cw = 9;
      const ch = (hw * 2) / rows;
      for (let c = 0; c < cols; c++) {
        for (let r = 0; r < rows; r++) {
          ctx.fillStyle = (c + r) % 2 === 0 ? '#f8fafc' : '#111827';
          ctx.fillRect(-13.5 + c * cw, -hw + r * ch, cw, ch + 0.5);
        }
      }
      ctx.restore();

      // Draw 10 staggered grid starting boxes
      for (let i = 0; i < 10; i++) {
        const slot = root.RaceTracks.getGridSlot(track, i);
        ctx.save();
        ctx.translate(slot.x, slot.y);
        ctx.rotate(slot.angle);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.58)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(10, -16);
        ctx.lineTo(24, -16);
        ctx.lineTo(24, 16);
        ctx.lineTo(10, 16);
        ctx.stroke();
        ctx.restore();
      }
    }

    _drawGrandstand(ctx, track, gs, pal) {
      const p = root.RaceTracks.sampleAt(track, gs.s);
      const x = p.x + p.nx * gs.side * gs.offset;
      const y = p.y + p.ny * gs.side * gs.offset;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(p.angle + (gs.side < 0 ? Math.PI : 0));

      const w = gs.len;
      const h = 68;
      // Drop shadow
      ctx.fillStyle = pal.shadow;
      roundRectPath(ctx, -w / 2 + 8, -h / 2 + 10, w, h, 8);
      ctx.fill();

      // Tiered concrete bleachers
      ctx.fillStyle = '#cbd5e1';
      roundRectPath(ctx, -w / 2, -h / 2, w, h, 6);
      ctx.fill();

      // Colored spectator dots
      const shirtColors = ['#ef4444', '#f59e0b', '#3b82f6', '#10b981', '#f8fafc', '#1e293b', '#ec4899'];
      let seed = Math.floor(gs.s * 9999);
      const rnd = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      for (let row = 0; row < 4; row++) {
        const ry = -h / 2 + 11 + row * 12;
        ctx.fillStyle = 'rgba(0,0,0,0.08)';
        ctx.fillRect(-w / 2 + 4, ry + 5, w - 8, 2);
        for (let cx = -w / 2 + 12; cx < w / 2 - 12; cx += 11) {
          if (rnd() < 0.14) continue;
          ctx.fillStyle = shirtColors[Math.floor(rnd() * shirtColors.length)];
          ctx.beginPath();
          ctx.arc(cx + (rnd() - 0.5) * 3, ry, 3.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Rear roof canopy edge
      ctx.fillStyle = pal.roofA;
      ctx.fillRect(-w / 2, h / 2 - 12, w, 12);
      ctx.restore();
    }

    _drawProp(ctx, t, pal) {
      ctx.save();
      ctx.translate(t.x, t.y);
      // Soft directional shadow
      ctx.fillStyle = pal.shadow;
      ctx.beginPath();
      ctx.ellipse(8, 10, t.r * 0.96, t.r * 0.88, 0.2, 0, Math.PI * 2);
      ctx.fill();

      if (t.kind === 'rock') {
        ctx.rotate(t.rot);
        ctx.fillStyle = '#9e5d38';
        ctx.beginPath();
        ctx.moveTo(-t.r, -t.r * 0.3);
        ctx.lineTo(-t.r * 0.3, -t.r);
        ctx.lineTo(t.r * 0.85, -t.r * 0.55);
        ctx.lineTo(t.r, t.r * 0.45);
        ctx.lineTo(t.r * 0.1, t.r * 0.95);
        ctx.lineTo(-t.r * 0.85, t.r * 0.5);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#c47b4e';
        ctx.beginPath();
        ctx.ellipse(-t.r * 0.2, -t.r * 0.22, t.r * 0.48, t.r * 0.36, -0.3, 0, Math.PI * 2);
        ctx.fill();
      } else if (t.kind === 'pine') {
        ctx.fillStyle = pal.treeA;
        ctx.beginPath();
        ctx.arc(0, 0, t.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = pal.treeB;
        ctx.beginPath();
        ctx.arc(-2, -2, t.r * 0.72, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = pal.treeHi;
        ctx.beginPath();
        ctx.arc(-4, -4, t.r * 0.42, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Multi-lobe leafy tree
        ctx.fillStyle = pal.treeA;
        for (let i = 0; i < 5; i++) {
          const a = t.rot + (i / 5) * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(Math.cos(a) * t.r * 0.34, Math.sin(a) * t.r * 0.34, t.r * 0.68, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = pal.treeB;
        for (let i = 0; i < 4; i++) {
          const a = t.rot + 0.5 + (i / 4) * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(Math.cos(a) * t.r * 0.24 - 2, Math.sin(a) * t.r * 0.24 - 2, t.r * 0.52, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = pal.treeHi;
        ctx.beginPath();
        ctx.arc(-t.r * 0.22, -t.r * 0.22, t.r * 0.36, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawGantry(ctx, track, countdownStage, time) {
      const p0 = root.RaceTracks.sampleAt(track, 0);
      ctx.save();
      ctx.translate(p0.x, p0.y);
      ctx.rotate(p0.angle);

      const hw = track.halfWidth + 28;
      // Gantry shadow
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(-6, -hw, 28, hw * 2);

      // Steel pillars
      ctx.fillStyle = '#334155';
      roundRectPath(ctx, -12, -hw - 10, 24, 22, 4);
      ctx.fill();
      roundRectPath(ctx, -12, hw - 12, 24, 22, 4);
      ctx.fill();

      // Overhead bridge beam
      const bg = ctx.createLinearGradient(-14, 0, 14, 0);
      bg.addColorStop(0, '#1e293b');
      bg.addColorStop(0.5, '#334155');
      bg.addColorStop(1, '#0f172a');
      ctx.fillStyle = bg;
      roundRectPath(ctx, -13, -hw, 26, hw * 2, 5);
      ctx.fill();

      // Accent red racing stripe
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(-13, -hw + 14, 4, (hw - 14) * 2);

      // Starting traffic lights (visible during countdown)
      for (let i = 0; i < 4; i++) {
        const ly = -48 + i * 32;
        ctx.fillStyle = '#090d14';
        roundRectPath(ctx, -9, ly - 9, 18, 18, 4);
        ctx.fill();

        let lampColor = '#272f3d';
        if (countdownStage === 4) {
          lampColor = '#22c55e';
        } else if (countdownStage > 0 && i < countdownStage) {
          lampColor = '#ef4444';
        } else if (countdownStage === 0) {
          lampColor = Math.sin(time * 2.5 + i) > 0.2 ? '#22c55e' : '#166534';
        }
        ctx.fillStyle = lampColor;
        ctx.beginPath();
        ctx.arc(0, ly, 5.2, 0, Math.PI * 2);
        ctx.fill();
        if (lampColor === '#ef4444' || lampColor === '#22c55e') {
          ctx.fillStyle = lampColor === '#ef4444' ? 'rgba(239,68,68,0.38)' : 'rgba(34,197,94,0.42)';
          ctx.beginPath();
          ctx.arc(0, ly, 11, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();
    }

    drawTrackHighlight(ctx, track, pulse) {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      traceCenterline(ctx, track);
      ctx.strokeStyle = `rgba(255, 224, 102, ${0.18 + pulse * 0.14})`;
      ctx.lineWidth = track.halfWidth * 2 + 26;
      ctx.stroke();

      traceCenterline(ctx, track);
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.32 + pulse * 0.18})`;
      ctx.lineWidth = 6;
      ctx.setLineDash([28, 28]);
      ctx.lineDashOffset = -pulse * 60;
      ctx.stroke();
      ctx.restore();
    }

    drawCar(ctx, car, opts = {}) {
      const app = car.appearance || {};
      const bodyColor = app.color || '#e12d39';
      const darkColor = app.dark || '#9b1c24';
      const rimColor = app.rim || '#dce3ec';
      const livery = app.livery || 'stripes';
      const spoiler = app.spoiler || 'sport';
      const number = app.number || 1;
      const engLvl = app.engineLevel || 1;
      const steer = car.steerAngle || 0;
      const isNight = !!opts.isNight;
      const scale = opts.scale || 1;

      ctx.save();
      ctx.translate(car.x, car.y);
      ctx.rotate(car.angle);
      ctx.scale(scale, scale);

      const L = 52; // length
      const W = 27; // width

      // Night headlight beams
      if (isNight) {
        const beamGrad = ctx.createRadialGradient(L / 2, 0, 4, L / 2 + 78, 0, 96);
        beamGrad.addColorStop(0, 'rgba(255, 248, 210, 0.44)');
        beamGrad.addColorStop(0.5, 'rgba(255, 244, 200, 0.14)');
        beamGrad.addColorStop(1, 'rgba(255, 244, 200, 0)');
        ctx.fillStyle = beamGrad;
        ctx.beginPath();
        ctx.moveTo(L / 2 - 2, -9);
        ctx.lineTo(L / 2 + 165, -52);
        ctx.lineTo(L / 2 + 165, 52);
        ctx.lineTo(L / 2 - 2, 9);
        ctx.closePath();
        ctx.fill();
      }

      // Drop shadow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
      roundRectPath(ctx, -L / 2 + 3, -W / 2 + 5, L, W + 1, 9);
      ctx.fill();

      // Rear twin exhaust flames when nitro or accelerating hard
      if (car.nitroActive) {
        const flicker = 0.78 + Math.random() * 0.48;
        for (const ey of [-6, 6]) {
          const fg = ctx.createLinearGradient(-L / 2, ey, -L / 2 - 28 * flicker, ey);
          fg.addColorStop(0, '#ffffff');
          fg.addColorStop(0.32, '#38bdf8');
          fg.addColorStop(0.7, '#2563eb');
          fg.addColorStop(1, 'rgba(37,99,235,0)');
          ctx.fillStyle = fg;
          ctx.beginPath();
          ctx.moveTo(-L / 2 + 1, ey - 3.6);
          ctx.lineTo(-L / 2 - 28 * flicker, ey);
          ctx.lineTo(-L / 2 + 1, ey + 3.6);
          ctx.closePath();
          ctx.fill();
        }
      } else if (car.exhaustPop > 0) {
        ctx.fillStyle = `rgba(251, 146, 60, ${car.exhaustPop})`;
        for (const ey of [-6, 6]) {
          ctx.beginPath();
          ctx.arc(-L / 2 - 4, ey, 4 * car.exhaustPop, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Exhaust tips (wider/twin when engine upgraded)
      ctx.fillStyle = '#94a3b8';
      const pipeOffsets = engLvl >= 3 ? [-6, 6] : [-5];
      for (const py of pipeOffsets) {
        ctx.fillRect(-L / 2 - 3, py - 2, 5, 4);
      }

      // Wheels (rear fixed, front articulated!)
      const drawWheel = (wx, wy, ang) => {
        ctx.save();
        ctx.translate(wx, wy);
        ctx.rotate(ang);
        ctx.fillStyle = '#111827';
        roundRectPath(ctx, -6.5, -3.5, 13, 7, 2.5);
        ctx.fill();
        ctx.fillStyle = rimColor;
        ctx.fillRect(-3.8, -1.3, 7.6, 2.6);
        ctx.restore();
      };
      drawWheel(-14, -W / 2 - 1, 0);
      drawWheel(-14, W / 2 + 1, 0);
      drawWheel(13, -W / 2 - 1, steer * 0.45);
      drawWheel(13, W / 2 + 1, steer * 0.45);

      // Front splitter lip
      ctx.fillStyle = '#0f172a';
      roundRectPath(ctx, L / 2 - 5, -W / 2 + 1, 7, W - 2, 3);
      ctx.fill();

      // Main sculpted car body
      const bodyGrad = ctx.createLinearGradient(0, -W / 2, 0, W / 2);
      bodyGrad.addColorStop(0, darkColor);
      bodyGrad.addColorStop(0.28, bodyColor);
      bodyGrad.addColorStop(0.55, bodyColor);
      bodyGrad.addColorStop(1, darkColor);
      ctx.fillStyle = bodyGrad;
      ctx.beginPath();
      ctx.moveTo(-L / 2 + 2, -W / 2 + 3);
      ctx.lineTo(L / 2 - 10, -W / 2 + 1);
      ctx.quadraticCurveTo(L / 2 + 1, -W / 2 + 4, L / 2, 0);
      ctx.quadraticCurveTo(L / 2 + 1, W / 2 - 4, L / 2 - 10, W / 2 - 1);
      ctx.lineTo(-L / 2 + 2, W / 2 - 3);
      ctx.quadraticCurveTo(-L / 2 - 2, 0, -L / 2 + 2, -W / 2 + 3);
      ctx.closePath();
      ctx.fill();

      // Specular metallic highlight streak
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Clip livery strictly inside body shape
      ctx.save();
      ctx.clip();
      const stripeCol = bodyColor === '#f4f6f8' || bodyColor === '#cbd5e1' || bodyColor === '#facc15'
        ? '#111827'
        : '#f8fafc';
      ctx.fillStyle = stripeCol;
      if (livery === 'stripes') {
        ctx.fillRect(-L / 2, -5.2, L, 3.6);
        ctx.fillRect(-L / 2, 1.6, L, 3.6);
      } else if (livery === 'center') {
        ctx.fillRect(-L / 2, -3.5, L, 7);
      } else if (livery === 'arrow') {
        ctx.beginPath();
        ctx.moveTo(L / 2, 0);
        ctx.lineTo(-4, -W / 2);
        ctx.lineTo(-14, -W / 2);
        ctx.lineTo(10, 0);
        ctx.lineTo(-14, W / 2);
        ctx.lineTo(-4, W / 2);
        ctx.closePath();
        ctx.fill();
      } else if (livery === 'check') {
        for (let r = 0; r < 6; r++) {
          for (let c = 0; c < 2; c++) {
            if ((r + c) % 2 === 0) {
              ctx.fillRect(-20 + c * 6, -W / 2 + r * 5, 6, 5);
            }
          }
        }
      }
      ctx.restore();

      // Upgraded hood scoop / blower visual (Engine Lv 4+)
      if (engLvl >= 4) {
        ctx.fillStyle = '#1e293b';
        roundRectPath(ctx, 8, -4.5, 9, 9, 2);
        ctx.fill();
        ctx.fillStyle = '#64748b';
        ctx.fillRect(14, -3.2, 2.5, 6.4);
      }

      // Cockpit canopy & windshield
      const glassGrad = ctx.createLinearGradient(8, -8, -10, 8);
      glassGrad.addColorStop(0, '#93c5fd');
      glassGrad.addColorStop(0.25, '#1e293b');
      glassGrad.addColorStop(1, '#090d14');
      ctx.fillStyle = glassGrad;
      ctx.beginPath();
      ctx.moveTo(-12, -8.5);
      ctx.lineTo(4, -7.8);
      ctx.quadraticCurveTo(10, 0, 4, 7.8);
      ctx.lineTo(-12, 8.5);
      ctx.quadraticCurveTo(-15, 0, -12, -8.5);
      ctx.closePath();
      ctx.fill();

      // Driver helmet dot
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(-2.5, 0, 4.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = darkColor;
      ctx.fillRect(-0.8, -3, 2.6, 6);

      // Windshield reflection line
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(4, -6);
      ctx.quadraticCurveTo(7.2, -2, 6, 3);
      ctx.stroke();

      // Roof / hood number badge
      if (number !== undefined && !opts.hideNumber) {
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.beginPath();
        ctx.arc(13, 0, 5.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 6.8px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(number), 13, 0.4);
      }

      // Headlights
      ctx.fillStyle = isNight ? '#fef08a' : '#fef9c3';
      ctx.fillRect(L / 2 - 4, -W / 2 + 3.5, 3, 4.5);
      ctx.fillRect(L / 2 - 4, W / 2 - 8, 3, 4.5);

      // Brake lights
      const braking = !!car.braking;
      ctx.fillStyle = braking ? '#ff2a3a' : '#7f1d1d';
      ctx.fillRect(-L / 2 + 0.5, -W / 2 + 4, 2.5, 5);
      ctx.fillRect(-L / 2 + 0.5, W / 2 - 9, 2.5, 5);
      if (braking || isNight) {
        ctx.fillStyle = braking ? 'rgba(255,42,58,0.48)' : 'rgba(239,68,68,0.22)';
        ctx.beginPath();
        ctx.arc(-L / 2, -W / 2 + 6.5, braking ? 8 : 5, 0, Math.PI * 2);
        ctx.arc(-L / 2, W / 2 - 6.5, braking ? 8 : 5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Rear spoiler
      if (spoiler === 'sport') {
        ctx.fillStyle = darkColor;
        roundRectPath(ctx, -L / 2 - 1, -W / 2 + 1, 5.5, W - 2, 2);
        ctx.fill();
      } else if (spoiler === 'gt') {
        ctx.fillStyle = '#0f172a';
        roundRectPath(ctx, -L / 2 - 3.5, -W / 2 - 2.5, 7, W + 5, 2);
        ctx.fill();
        ctx.fillStyle = bodyColor;
        ctx.fillRect(-L / 2 - 3, -W / 2 - 3.5, 6, 2);
        ctx.fillRect(-L / 2 - 3, W / 2 + 1.5, 6, 2);
      }

      ctx.restore();

      if (opts.showLabel && car.name) {
        this.drawCarLabel(ctx, car);
      }
    }

    drawCarLabel(ctx, car) {
      if (!car || !car.name) return;
      ctx.save();
      ctx.translate(car.x, car.y - 31);
      const label = car.isPlayer ? `ВЫ · ${car.name}` : car.name;
      ctx.font = car.isPlayer ? '700 11px system-ui, sans-serif' : '600 10px system-ui, sans-serif';
      const tw = ctx.measureText(label).width;
      const pw = tw + 12;
      ctx.fillStyle = car.isPlayer ? 'rgba(239, 68, 68, 0.94)' : (car.isRemote ? 'rgba(37, 99, 235, 0.9)' : 'rgba(15, 23, 42, 0.74)');
      roundRectPath(ctx, -pw / 2, -9, pw, 17, 8);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 0, -0.2);
      ctx.restore();
    }

    drawMinimap(ctx, track, cars, x, y, w, h) {
      const b = track.bounds;
      const spanX = b.maxX - b.minX;
      const spanY = b.maxY - b.minY;
      const scale = Math.min((w - 18) / spanX, (h - 18) / spanY);
      const ox = x + (w - spanX * scale) / 2 - b.minX * scale;
      const oy = y + (h - spanY * scale) / 2 - b.minY * scale;

      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      roundRectPath(ctx, x, y, w, h, 14);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Track loop
      const pts = track.points;
      ctx.beginPath();
      for (let i = 0; i < pts.length; i += 2) {
        const px = ox + pts[i].x * scale;
        const py = oy + pts[i].y * scale;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
      ctx.lineWidth = 5;
      ctx.stroke();

      // Start marker
      const p0 = pts[0];
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(ox + p0.x * scale, oy + p0.y * scale, 3.5, 0, Math.PI * 2);
      ctx.fill();

      // Cars
      for (const c of cars) {
        const cx = ox + c.x * scale;
        const cy = oy + c.y * scale;
        ctx.fillStyle = c.isPlayer ? '#facc15' : (c.appearance ? c.appearance.color : '#fff');
        ctx.beginPath();
        ctx.arc(cx, cy, c.isPlayer ? 4.8 : 3.2, 0, Math.PI * 2);
        ctx.fill();
        if (c.isPlayer) {
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    renderShowcaseCar(canvas, appearance, angle) {
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // Showroom floor turntable glow
      const rg = ctx.createRadialGradient(w / 2, h / 2, 14, w / 2, h / 2, Math.min(w, h) * 0.48);
      rg.addColorStop(0, 'rgba(255,255,255,0.16)');
      rg.addColorStop(0.65, 'rgba(255,255,255,0.04)');
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(w / 2, h / 2 + 4, 86, 56, 0, 0, Math.PI * 2);
      ctx.stroke();

      this.drawCar(ctx, {
        x: w / 2,
        y: h / 2,
        angle: angle || -0.35,
        steerAngle: Math.sin((angle || 0) * 1.6) * 0.4,
        nitroActive: false,
        exhaustPop: 0,
        braking: false,
        appearance
      }, {
        scale: 2.35,
        isNight: false,
        showLabel: false
      });
    }
  }

  root.RaceRenderer = RaceRenderer;
})(typeof window !== 'undefined' ? window : globalThis);
