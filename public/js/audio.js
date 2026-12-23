// Procedural Web Audio sound engine (zero external audio files needed).
(function (root) {
  'use strict';

  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.enabled = true;
      this.engineOsc1 = null;
      this.engineOsc2 = null;
      this.engineGain = null;
      this.engineFilter = null;
      this.skidGain = null;
      this.nitroGain = null;
      this.ready = false;
    }

    unlock() {
      if (this.ready) {
        if (this.ctx && this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
        return;
      }
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC();
        this.ready = true;
        this._setupContinuous();
      } catch (_) {
        this.ready = false;
      }
    }

    setEnabled(flag) {
      this.enabled = !!flag;
      if (!this.enabled) {
        this.stopContinuous();
      }
    }

    _setupContinuous() {
      if (!this.ctx) return;
      const ctx = this.ctx;

      // Engine synth (sawtooth + triangle harmonics through lowpass)
      this.engineOsc1 = ctx.createOscillator();
      this.engineOsc2 = ctx.createOscillator();
      this.engineOsc1.type = 'sawtooth';
      this.engineOsc2.type = 'triangle';
      this.engineOsc1.frequency.value = 60;
      this.engineOsc2.frequency.value = 120;

      this.engineFilter = ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 340;
      this.engineFilter.Q.value = 2.5;

      this.engineGain = ctx.createGain();
      this.engineGain.gain.value = 0;

      this.engineOsc1.connect(this.engineFilter);
      this.engineOsc2.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(ctx.destination);

      this.engineOsc1.start();
      this.engineOsc2.start();

      // White noise buffer for tire skid & nitro jet
      const bufSize = ctx.sampleRate * 1.5;
      const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      const skidSrc = ctx.createBufferSource();
      skidSrc.buffer = buf;
      skidSrc.loop = true;
      const skidFilter = ctx.createBiquadFilter();
      skidFilter.type = 'bandpass';
      skidFilter.frequency.value = 1450;
      skidFilter.Q.value = 4.5;
      this.skidGain = ctx.createGain();
      this.skidGain.gain.value = 0;
      skidSrc.connect(skidFilter);
      skidFilter.connect(this.skidGain);
      this.skidGain.connect(ctx.destination);
      skidSrc.start();

      const nitroSrc = ctx.createBufferSource();
      nitroSrc.buffer = buf;
      nitroSrc.loop = true;
      const nitroFilter = ctx.createBiquadFilter();
      nitroFilter.type = 'lowpass';
      nitroFilter.frequency.value = 650;
      this.nitroGain = ctx.createGain();
      this.nitroGain.gain.value = 0;
      nitroSrc.connect(nitroFilter);
      nitroFilter.connect(this.nitroGain);
      this.nitroGain.connect(ctx.destination);
      nitroSrc.start();
    }

    updateCarSound(speedRatio, throttle, drifting, nitroActive, inRace) {
      if (!this.ready || !this.ctx || !this.enabled || !inRace) {
        this.stopContinuous();
        return;
      }
      const now = this.ctx.currentTime;
      const r = Math.max(0, Math.min(1.4, speedRatio));
      // Simulated 5-speed gearbox pitch curve
      const gearPitch = ((r * 4.2) % 1) * 0.55 + r * 0.85;
      const baseFreq = 58 + gearPitch * 115 + (nitroActive ? 35 : 0);

      this.engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.04);
      this.engineOsc2.frequency.setTargetAtTime(baseFreq * 1.98, now, 0.04);
      this.engineFilter.frequency.setTargetAtTime(260 + r * 920 + (throttle > 0 ? 320 : 0), now, 0.05);
      const engVol = 0.022 + (throttle > 0 ? 0.028 : 0.008) + r * 0.018;
      this.engineGain.gain.setTargetAtTime(engVol, now, 0.06);

      const skidVol = drifting ? Math.min(0.055, r * 0.06) : 0;
      this.skidGain.gain.setTargetAtTime(skidVol, now, 0.04);

      const nitroVol = nitroActive ? 0.06 : 0;
      this.nitroGain.gain.setTargetAtTime(nitroVol, now, 0.05);
    }

    stopContinuous() {
      if (!this.ready || !this.ctx) return;
      const now = this.ctx.currentTime;
      if (this.engineGain) this.engineGain.gain.setTargetAtTime(0, now, 0.06);
      if (this.skidGain) this.skidGain.gain.setTargetAtTime(0, now, 0.06);
      if (this.nitroGain) this.nitroGain.gain.setTargetAtTime(0, now, 0.06);
    }

    _beep(freq, dur, type = 'sine', vol = 0.08, delay = 0, endFreq = null) {
      if (!this.enabled) return;
      this.unlock();
      if (!this.ctx) return;
      const ctx = this.ctx;
      const t0 = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (endFreq !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + dur);
      }
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(vol, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    }

    playClick() {
      this._beep(560, 0.06, 'triangle', 0.055, 0, 720);
    }

    playUpgrade() {
      this._beep(523.25, 0.09, 'triangle', 0.08, 0);
      this._beep(659.25, 0.09, 'triangle', 0.08, 0.06);
      this._beep(783.99, 0.16, 'triangle', 0.09, 0.12);
    }

    playError() {
      this._beep(210, 0.14, 'sawtooth', 0.05, 0, 150);
    }

    playCountdown(go) {
      if (go) {
        this._beep(880, 0.36, 'triangle', 0.12, 0, 1046);
      } else {
        this._beep(440, 0.16, 'triangle', 0.09, 0);
      }
    }

    playBump(strength = 0.5) {
      const vol = Math.min(0.11, 0.03 + strength * 0.07);
      this._beep(130, 0.11, 'square', vol, 0, 48);
    }

    playLap() {
      this._beep(660, 0.11, 'triangle', 0.08, 0);
      this._beep(880, 0.18, 'triangle', 0.09, 0.09);
    }

    playFinish(win) {
      if (win) {
        this._beep(523.25, 0.14, 'triangle', 0.09, 0);
        this._beep(659.25, 0.14, 'triangle', 0.09, 0.11);
        this._beep(783.99, 0.14, 'triangle', 0.09, 0.22);
        this._beep(1046.5, 0.38, 'triangle', 0.11, 0.33);
      } else {
        this._beep(440, 0.16, 'triangle', 0.08, 0);
        this._beep(554.37, 0.16, 'triangle', 0.08, 0.13);
        this._beep(659.25, 0.28, 'triangle', 0.09, 0.26);
      }
    }
  }

  root.SoundEngine = SoundEngine;
})(typeof window !== 'undefined' ? window : globalThis);
