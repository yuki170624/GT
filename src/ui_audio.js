// ============================================================================
// LOS METRO // V — AAA Dark-Glass UI/HUD, 3D-Tilted LOS Radar, Weapon Wheel
//                  & Multi-Layered Procedural Web Audio Synthesizer
// ============================================================================

import * as THREE from 'three';
import {
  CITY_HALF,
  ROAD_COORDS,
  ROAD_W,
  ALLEY_W,
  DISTRICTS,
  getDistrictAt,
  WEAPONS,
  CAR_SPECS,
  TIME_PRESETS
} from './config.js';

// ============================================================================
// 1. MULTI-LAYERED PROCEDURAL WEB AUDIO ENGINE (AudioFX)
// ============================================================================

const BGM_BASS_NOTES = [
  73.42, 73.42, 87.31, 73.42, 98.00, 73.42, 110.00, 130.81,
  73.42, 73.42, 87.31, 98.00, 65.41, 65.41, 82.41, 87.31
];
const BGM_ARP_NOTES = [
  293.66, 349.23, 440.00, 523.25, 440.00, 349.23, 392.00, 440.00,
  293.66, 349.23, 466.16, 440.00, 329.63, 392.00, 440.00, 587.33
];

function makeSaturationCurve(amount = 24) {
  const n = 256;
  const curve = new Float32Array(n);
  const k = amount;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

export const AudioFX = {
  ctx: null,
  masterGain: null,
  sfxGain: null,
  bgmGain: null,
  echoSend: null,
  compressor: null,
  noiseBuffer: null,
  pinkBuffer: null,

  initialized: false,
  muted: false,
  bgmEnabled: false,
  _unlockBound: false,

  // Continuous synthesis nodes
  engOsc1: null,
  engOsc2: null,
  engOsc3: null,
  engFilter: null,
  engGain: null,
  shiftCutUntil: 0,

  squealGain: null,
  squealBp1: null,
  squealBp2: null,

  nitroGain: null,
  nitroOsc: null,

  sirenOsc: null,
  sirenGain: null,
  sirenPhase: 0,

  heliGain: null,
  heliGateGain: null,
  heliLfo: null,

  drillOsc: null,
  drillFm: null,
  drillNoiseGain: null,
  drillGain: null,

  // BGM step scheduler state
  _bgmTimer: null,
  _bgmStep: 0,
  _bgmNextTime: 0,
  _lastWanted: 0,
  _lastAlarmAt: 0,
  _lastStepAt: 0,

  init() {
    if (this.initialized && this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return true;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      const ac = new AudioCtx();
      this.ctx = ac;

      // Master Compressor + Gain
      const comp = ac.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 6;
      comp.attack.value = 0.003;
      comp.release.value = 0.16;
      this.compressor = comp;

      const master = ac.createGain();
      master.gain.value = this.muted ? 0 : 0.88;
      this.masterGain = master;

      const sfx = ac.createGain();
      sfx.gain.value = 0.95;
      this.sfxGain = sfx;

      const bgm = ac.createGain();
      bgm.gain.value = this.bgmEnabled ? 0.14 : 0.0;
      this.bgmGain = bgm;

      // Urban Canyon Slapback Echo Bus (for gunshots & blasts)
      const echoIn = ac.createGain();
      echoIn.gain.value = 0.32;
      const echoDelay = ac.createDelay(0.5);
      echoDelay.delayTime.value = 0.115;
      const echoFilter = ac.createBiquadFilter();
      echoFilter.type = 'bandpass';
      echoFilter.frequency.value = 1450;
      echoFilter.Q.value = 0.85;
      const echoFb = ac.createGain();
      echoFb.gain.value = 0.25;

      echoIn.connect(echoDelay);
      echoDelay.connect(echoFilter);
      echoFilter.connect(echoFb);
      echoFb.connect(echoDelay);
      echoFilter.connect(comp);
      this.echoSend = echoIn;

      sfx.connect(comp);
      bgm.connect(comp);
      comp.connect(master);
      master.connect(ac.destination);

      // Shared White & Pink Noise Buffers (zero per-shot allocation)
      const sampleRate = ac.sampleRate;
      const len = Math.floor(sampleRate * 2.0);
      const whiteBuf = ac.createBuffer(1, len, sampleRate);
      const pinkBuf = ac.createBuffer(1, len, sampleRate);
      const wData = whiteBuf.getChannelData(0);
      const pData = pinkBuf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        wData[i] = w;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        pData[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      }
      this.noiseBuffer = whiteBuf;
      this.pinkBuffer = pinkBuf;

      // --- 1) Multi-Harmonic Sports Exhaust Engine ---
      const engGain = ac.createGain();
      engGain.gain.value = 0.0;
      const engShaper = ac.createWaveShaper();
      engShaper.curve = makeSaturationCurve(20);
      engShaper.oversample = '2x';
      const engFilter = ac.createBiquadFilter();
      engFilter.type = 'lowpass';
      engFilter.frequency.value = 260;
      engFilter.Q.value = 2.6;

      const osc1 = ac.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 55;
      const g1 = ac.createGain();
      g1.gain.value = 0.45;

      const osc2 = ac.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 27.5;
      const g2 = ac.createGain();
      g2.gain.value = 0.52;

      const osc3 = ac.createOscillator();
      osc3.type = 'sawtooth';
      osc3.frequency.value = 82.5;
      osc3.detune.value = 7;
      const g3 = ac.createGain();
      g3.gain.value = 0.28;

      osc1.connect(g1); g1.connect(engFilter);
      osc2.connect(g2); g2.connect(engFilter);
      osc3.connect(g3); g3.connect(engFilter);
      engFilter.connect(engShaper);
      engShaper.connect(engGain);
      engGain.connect(sfx);

      osc1.start();
      osc2.start();
      osc3.start();
      this.engOsc1 = osc1;
      this.engOsc2 = osc2;
      this.engOsc3 = osc3;
      this.engFilter = engFilter;
      this.engGain = engGain;

      // --- 2) Dual-Bandpass Tire Squeal ---
      const squealSrc = ac.createBufferSource();
      squealSrc.buffer = whiteBuf;
      squealSrc.loop = true;

      const bp1 = ac.createBiquadFilter();
      bp1.type = 'bandpass';
      bp1.frequency.value = 1520;
      bp1.Q.value = 10.5;

      const bp2 = ac.createBiquadFilter();
      bp2.type = 'bandpass';
      bp2.frequency.value = 2460;
      bp2.Q.value = 12.0;

      const squealGain = ac.createGain();
      squealGain.gain.value = 0.0;

      squealSrc.connect(bp1);
      squealSrc.connect(bp2);
      bp1.connect(squealGain);
      bp2.connect(squealGain);
      squealGain.connect(sfx);
      squealSrc.start();

      this.squealBp1 = bp1;
      this.squealBp2 = bp2;
      this.squealGain = squealGain;

      // --- 3) Nitro Boost Jet & Turbine Whine ---
      const nitroNoise = ac.createBufferSource();
      nitroNoise.buffer = pinkBuf;
      nitroNoise.loop = true;
      const nitroFilter = ac.createBiquadFilter();
      nitroFilter.type = 'bandpass';
      nitroFilter.frequency.value = 1100;
      nitroFilter.Q.value = 1.4;

      const nitroOsc = ac.createOscillator();
      nitroOsc.type = 'sine';
      nitroOsc.frequency.value = 2100;
      const nitroOscGain = ac.createGain();
      nitroOscGain.gain.value = 0.18;

      const nitroGain = ac.createGain();
      nitroGain.gain.value = 0.0;

      nitroNoise.connect(nitroFilter);
      nitroFilter.connect(nitroGain);
      nitroOsc.connect(nitroOscGain);
      nitroOscGain.connect(nitroGain);
      nitroGain.connect(sfx);
      nitroNoise.start();
      nitroOsc.start();
      this.nitroOsc = nitroOsc;
      this.nitroGain = nitroGain;

      // --- 4) Police Wail / Yelp Siren ---
      const sirenOsc = ac.createOscillator();
      sirenOsc.type = 'sawtooth';
      sirenOsc.frequency.value = 720;
      const sirenFilter = ac.createBiquadFilter();
      sirenFilter.type = 'lowpass';
      sirenFilter.frequency.value = 2250;
      const sirenGain = ac.createGain();
      sirenGain.gain.value = 0.0;

      sirenOsc.connect(sirenFilter);
      sirenFilter.connect(sirenGain);
      sirenGain.connect(sfx);
      sirenGain.connect(echoIn);
      sirenOsc.start();
      this.sirenOsc = sirenOsc;
      this.sirenGain = sirenGain;

      // --- 5) Police Helicopter Rotor Chop-Chop ---
      const heliSrc = ac.createBufferSource();
      heliSrc.buffer = pinkBuf;
      heliSrc.loop = true;
      const heliLp = ac.createBiquadFilter();
      heliLp.type = 'lowpass';
      heliLp.frequency.value = 240;
      heliLp.Q.value = 2.2;

      const heliGate = ac.createGain();
      heliGate.gain.value = 0.5;
      const heliLfo = ac.createOscillator();
      heliLfo.type = 'sine';
      heliLfo.frequency.value = 11.5; // Rotor blade pass rate
      const heliLfoDepth = ac.createGain();
      heliLfoDepth.gain.value = 0.48;
      heliLfo.connect(heliLfoDepth);
      heliLfoDepth.connect(heliGate.gain);

      const heliGain = ac.createGain();
      heliGain.gain.value = 0.0;

      heliSrc.connect(heliLp);
      heliLp.connect(heliGate);
      heliGate.connect(heliGain);
      heliGain.connect(sfx);
      heliSrc.start();
      heliLfo.start();
      this.heliGateGain = heliGate;
      this.heliLfo = heliLfo;
      this.heliGain = heliGain;

      // --- 6) Thermal Vault Drill Continuous ---
      const drillOsc = ac.createOscillator();
      drillOsc.type = 'sawtooth';
      drillOsc.frequency.value = 640;
      const drillFm = ac.createOscillator();
      drillFm.type = 'square';
      drillFm.frequency.value = 94;
      const drillFmGain = ac.createGain();
      drillFmGain.gain.value = 85;
      drillFm.connect(drillFmGain);
      drillFmGain.connect(drillOsc.frequency);

      const drillNoise = ac.createBufferSource();
      drillNoise.buffer = whiteBuf;
      drillNoise.loop = true;
      const drillBp = ac.createBiquadFilter();
      drillBp.type = 'bandpass';
      drillBp.frequency.value = 3900;
      drillBp.Q.value = 3.2;

      const drillGain = ac.createGain();
      drillGain.gain.value = 0.0;

      drillOsc.connect(drillGain);
      drillNoise.connect(drillBp);
      drillBp.connect(drillGain);
      drillGain.connect(sfx);
      drillOsc.start();
      drillFm.start();
      drillNoise.start();
      this.drillOsc = drillOsc;
      this.drillFm = drillFm;
      this.drillGain = drillGain;

      this.initialized = true;
      this._bindAutoUnlock();
      if (this.bgmEnabled) this._startBGMLoop();
      return true;
    } catch (_err) {
      return false;
    }
  },

  _bindAutoUnlock() {
    if (this._unlockBound) return;
    this._unlockBound = true;
    const resume = () => {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    };
    window.addEventListener('pointerdown', resume, { passive: true });
    window.addEventListener('keydown', resume, { passive: true });
  },

  _ensureReady() {
    if (!this.initialized) this.init();
    if (!this.ctx) return false;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return true;
  },

  toggleMute() {
    this._ensureReady();
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0.0 : 0.88, this.ctx.currentTime, 0.03);
    }
    return this.muted;
  },

  toggleBGM() {
    this._ensureReady();
    this.bgmEnabled = !this.bgmEnabled;
    if (this.bgmGain && this.ctx) {
      this.bgmGain.gain.setTargetAtTime(this.bgmEnabled ? 0.14 : 0.0, this.ctx.currentTime, 0.08);
    }
    if (this.bgmEnabled) {
      this._startBGMLoop();
    } else {
      this._stopBGMLoop();
    }
    return this.bgmEnabled;
  },

  _startBGMLoop() {
    if (this._bgmTimer || !this.ctx) return;
    this._bgmNextTime = this.ctx.currentTime + 0.05;
    this._bgmStep = 0;
    this._bgmTimer = setInterval(() => {
      if (!this.bgmEnabled || this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const stepDur = 60 / 118 / 4; // 118 BPM 16th-note pulse
      while (this._bgmNextTime < this.ctx.currentTime + 0.18) {
        this._scheduleBGMStep(this._bgmStep, this._bgmNextTime, stepDur);
        this._bgmNextTime += stepDur;
        this._bgmStep = (this._bgmStep + 1) % 16;
      }
    }, 60);
  },

  _stopBGMLoop() {
    if (this._bgmTimer) {
      clearInterval(this._bgmTimer);
      this._bgmTimer = null;
    }
  },

  _scheduleBGMStep(step, t, dur) {
    const ac = this.ctx;
    if (!ac || !this.bgmGain) return;

    // Sub synth bass pulse
    const bassFreq = BGM_BASS_NOTES[step % BGM_BASS_NOTES.length];
    const osc = ac.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(bassFreq, t);

    const flt = ac.createBiquadFilter();
    flt.type = 'lowpass';
    const heat = Math.min(1, this._lastWanted / 5);
    flt.frequency.setValueAtTime(240 + heat * 620, t);
    flt.frequency.exponentialRampToValueAtTime(110 + heat * 180, t + dur * 0.9);
    flt.Q.value = 3.5;

    const g = ac.createGain();
    const accent = step % 4 === 0 ? 0.42 : 0.26;
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(accent, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur * 0.92);

    osc.connect(flt);
    flt.connect(g);
    g.connect(this.bgmGain);
    osc.start(t);
    osc.stop(t + dur);

    // Tense minor arpeggio on off-steps or high wanted level
    if (step % 2 === 1 || heat > 0.1) {
      const arpOsc = ac.createOscillator();
      arpOsc.type = 'triangle';
      arpOsc.frequency.setValueAtTime(BGM_ARP_NOTES[step % BGM_ARP_NOTES.length], t);
      const ag = ac.createGain();
      ag.gain.setValueAtTime(0.001, t);
      ag.gain.linearRampToValueAtTime(0.11 + heat * 0.10, t + 0.006);
      ag.gain.exponentialRampToValueAtTime(0.001, t + dur * 0.85);
      arpOsc.connect(ag);
      ag.connect(this.bgmGain);
      arpOsc.start(t);
      arpOsc.stop(t + dur);
    }

    // Crisp hi-hat tick when wanted or on 8th notes
    if ((step % 2 === 0 || heat >= 0.4) && this.noiseBuffer) {
      const hh = ac.createBufferSource();
      hh.buffer = this.noiseBuffer;
      const hp = ac.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 6800;
      const hg = ac.createGain();
      hg.gain.setValueAtTime(step % 4 === 2 ? 0.12 : 0.05, t);
      hg.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
      hh.connect(hp);
      hp.connect(hg);
      hg.connect(this.bgmGain);
      hh.start(t);
      hh.stop(t + 0.05);
    }
  },

  updateContinuous(state = {}, now = performance.now() * 0.001) {
    if (!this.initialized || !this.ctx || this.ctx.state !== 'running') return;
    const ac = this.ctx;
    const t = ac.currentTime;

    const {
      inCar = false,
      rpm = 0,
      spdKmh = 0,
      squealAmt = 0,
      nitroActive = false,
      copDist = Infinity,
      wanted = 0,
      heliActive = false,
      drillDist = Infinity
    } = state || {};

    this._lastWanted = wanted || 0;

    // 1) Sports Exhaust Engine
    if (inCar) {
      // Normalize rpm whether passed as 0..1 or 800..8000
      const rpmNorm = rpm > 2.5 ? Math.max(0, Math.min(1, (rpm - 800) / 7200)) : Math.max(0, Math.min(1, rpm));
      const baseHz = 46 + rpmNorm * 188 + Math.min(28, spdKmh * 0.11);
      const isShiftCut = t < this.shiftCutUntil;
      const targetGain = isShiftCut ? 0.04 : (0.11 + rpmNorm * 0.16 + (nitroActive ? 0.05 : 0));

      this.engOsc1.frequency.setTargetAtTime(baseHz, t, 0.035);
      this.engOsc2.frequency.setTargetAtTime(baseHz * 0.5, t, 0.035);
      this.engOsc3.frequency.setTargetAtTime(baseHz * 1.5, t, 0.035);
      this.engFilter.frequency.setTargetAtTime(
        240 + rpmNorm * 2650 + (nitroActive ? 950 : 0),
        t,
        0.04
      );
      this.engGain.gain.setTargetAtTime(targetGain, t, 0.03);
    } else {
      this.engGain.gain.setTargetAtTime(0.0, t, 0.06);
    }

    // 2) Tire Squeal
    const sq = inCar ? Math.max(0, Math.min(1, squealAmt || 0)) : 0;
    if (sq > 0.03) {
      const mod = Math.sin(now * 23) * 65 + Math.min(260, spdKmh * 1.4);
      this.squealBp1.frequency.setTargetAtTime(1440 + mod, t, 0.03);
      this.squealBp2.frequency.setTargetAtTime(2380 + mod * 1.25, t, 0.03);
      this.squealGain.gain.setTargetAtTime(sq * 0.22, t, 0.035);
    } else {
      this.squealGain.gain.setTargetAtTime(0.0, t, 0.05);
    }

    // 3) Nitro Boost
    if (inCar && nitroActive) {
      this.nitroOsc.frequency.setTargetAtTime(2200 + Math.min(1400, spdKmh * 6.5), t, 0.05);
      this.nitroGain.gain.setTargetAtTime(0.18, t, 0.04);
    } else {
      this.nitroGain.gain.setTargetAtTime(0.0, t, 0.06);
    }

    // 4) Police Siren (Wail / Yelp with distance attenuation)
    const dCop = Number.isFinite(copDist) ? copDist : Infinity;
    if (wanted > 0 && dCop < 175) {
      const prox = Math.max(0, 1 - dCop / 175);
      const yelpMode = dCop < 38 || wanted >= 4;
      const rate = yelpMode ? 5.6 : 0.44;
      const sweep = Math.sin(now * Math.PI * 2 * rate);
      const sFreq = yelpMode ? (1040 + sweep * 390) : (910 + sweep * 330);
      this.sirenOsc.frequency.setTargetAtTime(sFreq, t, 0.025);
      this.sirenGain.gain.setTargetAtTime(prox * prox * 0.13, t, 0.06);
    } else {
      this.sirenGain.gain.setTargetAtTime(0.0, t, 0.08);
    }

    // 5) Police Helicopter Rotor Pulse
    if (heliActive && wanted > 0) {
      this.heliGain.gain.setTargetAtTime(0.20, t, 0.10);
    } else {
      this.heliGain.gain.setTargetAtTime(0.0, t, 0.12);
    }

    // 6) Thermal Vault Drill
    const dDrill = Number.isFinite(drillDist) ? drillDist : Infinity;
    if (dDrill < 40) {
      const att = Math.max(0, 1 - dDrill / 40);
      const loadJitter = Math.sin(now * 34) * 38;
      this.drillOsc.frequency.setTargetAtTime(660 + loadJitter, t, 0.03);
      this.drillGain.gain.setTargetAtTime(att * 0.14, t, 0.05);
    } else {
      this.drillGain.gain.setTargetAtTime(0.0, t, 0.06);
    }
  },

  gearShift() {
    if (!this._ensureReady() || this.muted) return;
    const ac = this.ctx;
    const t = ac.currentTime;
    this.shiftCutUntil = t + 0.065;

    // Exhaust shift pop / crackle
    const popOsc = ac.createOscillator();
    popOsc.type = 'triangle';
    popOsc.frequency.setValueAtTime(135, t + 0.015);
    popOsc.frequency.exponentialRampToValueAtTime(38, t + 0.095);
    const popGain = ac.createGain();
    popGain.gain.setValueAtTime(0.28, t + 0.015);
    popGain.gain.exponentialRampToValueAtTime(0.001, t + 0.10);
    popOsc.connect(popGain);
    popGain.connect(this.sfxGain);
    popOsc.start(t + 0.015);
    popOsc.stop(t + 0.11);

    // Turbo wastegate flutter ("stu-tu-tu")
    if (this.noiseBuffer) {
      const src = ac.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ac.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2900, t);
      bp.frequency.exponentialRampToValueAtTime(1600, t + 0.16);
      bp.Q.value = 5.5;
      const fg = ac.createGain();
      fg.gain.setValueAtTime(0.001, t);
      fg.gain.linearRampToValueAtTime(0.14, t + 0.02);
      fg.gain.setValueAtTime(0.05, t + 0.055);
      fg.gain.linearRampToValueAtTime(0.11, t + 0.085);
      fg.gain.exponentialRampToValueAtTime(0.001, t + 0.17);
      src.connect(bp);
      bp.connect(fg);
      fg.connect(this.sfxGain);
      src.start(t);
      src.stop(t + 0.18);
    }
  },

  shoot(id = 'pistol') {
    if (!this._ensureReady() || this.muted) return;
    const ac = this.ctx;
    const t = ac.currentTime;

    const presets = {
      pistol:  { punchStart: 210, punchEnd: 48, dur: 0.13, noiseFreq: 1850, noiseQ: 1.1, vol: 0.42, echo: 0.35 },
      smg:     { punchStart: 255, punchEnd: 62, dur: 0.09, noiseFreq: 2350, noiseQ: 1.4, vol: 0.32, echo: 0.24 },
      shotgun: { punchStart: 145, punchEnd: 30, dur: 0.26, noiseFreq: 1050, noiseQ: 0.7, vol: 0.62, echo: 0.55 },
      ar:      { punchStart: 230, punchEnd: 44, dur: 0.15, noiseFreq: 2100, noiseQ: 1.0, vol: 0.46, echo: 0.44 },
      heavy:   { punchStart: 128, punchEnd: 28, dur: 0.30, noiseFreq: 680,  noiseQ: 2.2, vol: 0.58, echo: 0.50 }
    };
    const p = presets[id] || presets.pistol;
    const jitter = 0.96 + Math.random() * 0.08;

    // Sub-chamber transient thump
    const osc = ac.createOscillator();
    osc.type = id === 'heavy' ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(p.punchStart * jitter, t);
    osc.frequency.exponentialRampToValueAtTime(p.punchEnd, t + p.dur * 0.85);

    const og = ac.createGain();
    og.gain.setValueAtTime(p.vol, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + p.dur);
    osc.connect(og);
    og.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + p.dur + 0.01);

    // Supersonic propellant crack + urban canyon echo
    if (this.noiseBuffer) {
      const nSrc = ac.createBufferSource();
      nSrc.buffer = this.noiseBuffer;
      const flt = ac.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.setValueAtTime(p.noiseFreq * jitter, t);
      flt.frequency.exponentialRampToValueAtTime(p.noiseFreq * 0.42, t + p.dur);
      flt.Q.value = p.noiseQ;

      const ng = ac.createGain();
      ng.gain.setValueAtTime(p.vol * 0.95, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + p.dur);

      nSrc.connect(flt);
      flt.connect(ng);
      ng.connect(this.sfxGain);
      if (this.echoSend) {
        const send = ac.createGain();
        send.gain.value = p.echo;
        ng.connect(send);
        send.connect(this.echoSend);
      }
      nSrc.start(t);
      nSrc.stop(t + p.dur + 0.02);
    }
  },

  hit(isCrit = false) {
    if (!this._ensureReady() || this.muted) return;
    const ac = this.ctx;
    const t = ac.currentTime;

    const osc = ac.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isCrit ? 1480 : 320, t);
    osc.frequency.exponentialRampToValueAtTime(isCrit ? 620 : 110, t + 0.065);

    const g = ac.createGain();
    g.gain.setValueAtTime(isCrit ? 0.30 : 0.20, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.075);

    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.08);

    if (isCrit) {
      const ping = ac.createOscillator();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(2450, t + 0.01);
      ping.frequency.exponentialRampToValueAtTime(1960, t + 0.11);
      const pg = ac.createGain();
      pg.gain.setValueAtTime(0.18, t + 0.01);
      pg.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      ping.connect(pg);
      pg.connect(this.sfxGain);
      ping.start(t + 0.01);
      ping.stop(t + 0.125);
    }
  },

  step() {
    if (!this._ensureReady() || this.muted || !this.pinkBuffer) return;
    const ac = this.ctx;
    const t = ac.currentTime;
    if (t - this._lastStepAt < 0.14) return;
    this._lastStepAt = t;

    const src = ac.createBufferSource();
    src.buffer = this.pinkBuffer;
    const bp = ac.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 420 + Math.random() * 180;
    bp.Q.value = 1.8;

    const g = ac.createGain();
    g.gain.setValueAtTime(0.085, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.055);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.sfxGain);
    src.start(t, Math.random() * 0.6, 0.065);
  },

  doorClunk() {
    if (!this._ensureReady() || this.muted) return;
    const ac = this.ctx;
    const t = ac.currentTime;

    // Latch click + solid luxury door thud
    const latch = ac.createOscillator();
    latch.type = 'square';
    latch.frequency.setValueAtTime(920, t);
    latch.frequency.exponentialRampToValueAtTime(280, t + 0.03);
    const lg = ac.createGain();
    lg.gain.setValueAtTime(0.14, t);
    lg.gain.exponentialRampToValueAtTime(0.001, t + 0.035);
    latch.connect(lg);
    lg.connect(this.sfxGain);
    latch.start(t);
    latch.stop(t + 0.04);

    const thud = ac.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(125, t + 0.055);
    thud.frequency.exponentialRampToValueAtTime(42, t + 0.19);
    const tg = ac.createGain();
    tg.gain.setValueAtTime(0.34, t + 0.055);
    tg.gain.exponentialRampToValueAtTime(0.001, t + 0.20);
    thud.connect(tg);
    tg.connect(this.sfxGain);
    thud.start(t + 0.055);
    thud.stop(t + 0.21);
  },

  crash(mag = 1.0) {
    if (!this._ensureReady() || this.muted) return;
    const ac = this.ctx;
    const t = ac.currentTime;
    const intensity = Math.max(0.18, Math.min(1.0, mag > 1.5 ? mag / 22 : mag));

    const osc = ac.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(34, t + 0.24);
    const og = ac.createGain();
    og.gain.setValueAtTime(intensity * 0.46, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
    osc.connect(og);
    og.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.27);

    if (this.noiseBuffer) {
      const src = ac.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ac.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1250, t);
      bp.frequency.exponentialRampToValueAtTime(380, t + 0.30);
      bp.Q.value = 1.1;
      const ng = ac.createGain();
      ng.gain.setValueAtTime(intensity * 0.50, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.sfxGain);
      src.start(t);
      src.stop(t + 0.34);
    }
  },

  bodyThud() {
    if (!this._ensureReady() || this.muted) return;
    const ac = this.ctx;
    const t = ac.currentTime;

    const osc = ac.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, t);
    osc.frequency.exponentialRampToValueAtTime(36, t + 0.16);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.38, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.19);
  },

  tireBurst() {
    if (!this._ensureReady() || this.muted) return;
    const ac = this.ctx;
    const t = ac.currentTime;

    // Sharp rubber blowout pop + rapid air-pressure hiss
    const pop = ac.createOscillator();
    pop.type = 'triangle';
    pop.frequency.setValueAtTime(195, t);
    pop.frequency.exponentialRampToValueAtTime(38, t + 0.15);
    const pg = ac.createGain();
    pg.gain.setValueAtTime(0.52, t);
    pg.gain.exponentialRampToValueAtTime(0.001, t + 0.17);
    pop.connect(pg);
    pg.connect(this.sfxGain);
    pop.start(t);
    pop.stop(t + 0.18);

    if (this.noiseBuffer) {
      // Initial blowout crack
      const crack = ac.createBufferSource();
      crack.buffer = this.noiseBuffer;
      const bp = ac.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1650, t);
      bp.frequency.exponentialRampToValueAtTime(520, t + 0.18);
      bp.Q.value = 1.3;
      const cg = ac.createGain();
      cg.gain.setValueAtTime(0.46, t);
      cg.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
      crack.connect(bp);
      bp.connect(cg);
      cg.connect(this.sfxGain);
      if (this.echoSend) cg.connect(this.echoSend);
      crack.start(t);
      crack.stop(t + 0.20);

      // Escaping air hiss ("pshhhhh")
      const hiss = ac.createBufferSource();
      hiss.buffer = this.noiseBuffer;
      const hp = ac.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(3600, t + 0.03);
      hp.frequency.exponentialRampToValueAtTime(1900, t + 0.48);
      const hg = ac.createGain();
      hg.gain.setValueAtTime(0.001, t);
      hg.gain.linearRampToValueAtTime(0.24, t + 0.045);
      hg.gain.exponentialRampToValueAtTime(0.001, t + 0.50);
      hiss.connect(hp);
      hp.connect(hg);
      hg.connect(this.sfxGain);
      hiss.start(t + 0.02);
      hiss.stop(t + 0.52);
    }
  },

  puncture() {
    this.tireBurst();
  },

  explosion() {
    if (!this._ensureReady() || this.muted) return;
    const ac = this.ctx;
    const t = ac.currentTime;

    // Massive sub-bass shockwave
    const sub = ac.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(98, t);
    sub.frequency.exponentialRampToValueAtTime(22, t + 0.85);
    const sg = ac.createGain();
    sg.gain.setValueAtTime(0.85, t);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 0.95);
    sub.connect(sg);
    sg.connect(this.sfxGain);
    sub.start(t);
    sub.stop(t + 0.98);

    // Fireball roar + debris tail
    if (this.pinkBuffer) {
      const src = ac.createBufferSource();
      src.buffer = this.pinkBuffer;
      const lp = ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2600, t);
      lp.frequency.exponentialRampToValueAtTime(180, t + 1.25);

      const ng = ac.createGain();
      ng.gain.setValueAtTime(0.82, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 1.32);

      src.connect(lp);
      lp.connect(ng);
      ng.connect(this.sfxGain);
      if (this.echoSend) ng.connect(this.echoSend);
      src.start(t);
      src.stop(t + 1.35);
    }
  },

  waterSplash() {
    if (!this._ensureReady() || this.muted || !this.noiseBuffer) return;
    const ac = this.ctx;
    const t = ac.currentTime;

    const src = ac.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ac.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1400, t);
    bp.frequency.exponentialRampToValueAtTime(480, t + 0.55);
    bp.Q.value = 1.2;

    const g = ac.createGain();
    g.gain.setValueAtTime(0.01, t);
    g.gain.linearRampToValueAtTime(0.32, t + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.60);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.sfxGain);
    src.start(t);
    src.stop(t + 0.62);
  },

  glass() {
    if (!this._ensureReady() || this.muted) return;
    const ac = this.ctx;
    const t = ac.currentTime;

    // High-frequency noise burst + crystalline glass shards
    if (this.noiseBuffer) {
      const src = ac.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = ac.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 3400;
      const g = ac.createGain();
      g.gain.setValueAtTime(0.32, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      src.connect(hp);
      hp.connect(g);
      g.connect(this.sfxGain);
      src.start(t);
      src.stop(t + 0.24);
    }

    const shards = [2950, 3680, 4420, 5180, 6120];
    for (let i = 0; i < shards.length; i++) {
      const delay = i * 0.024 + Math.random() * 0.02;
      const osc = ac.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(shards[i] * (0.95 + Math.random() * 0.1), t + delay);
      const sg = ac.createGain();
      sg.gain.setValueAtTime(0.11, t + delay);
      sg.gain.exponentialRampToValueAtTime(0.001, t + delay + 0.11);
      osc.connect(sg);
      sg.connect(this.sfxGain);
      osc.start(t + delay);
      osc.stop(t + delay + 0.12);
    }
  },

  alarm() {
    if (!this._ensureReady() || this.muted) return;
    const ac = this.ctx;
    const t = ac.currentTime;
    if (t - this._lastAlarmAt < 1.2) return;
    this._lastAlarmAt = t;

    for (let i = 0; i < 4; i++) {
      const st = t + i * 0.24;
      const osc = ac.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(880, st);
      osc.frequency.setValueAtTime(1180, st + 0.10);
      const flt = ac.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.value = 2400;
      const g = ac.createGain();
      g.gain.setValueAtTime(0.16, st);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.21);
      osc.connect(flt);
      flt.connect(g);
      g.connect(this.sfxGain);
      osc.start(st);
      osc.stop(st + 0.22);
    }
  },

  cash() {
    if (!this._ensureReady() || this.muted) return;
    const ac = this.ctx;
    const t = ac.currentTime;

    const notes = [1046.5, 1318.5, 1568.0, 2093.0];
    for (let i = 0; i < notes.length; i++) {
      const st = t + i * 0.045;
      const osc = ac.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notes[i], st);
      const g = ac.createGain();
      g.gain.setValueAtTime(0.18, st);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.18);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(st);
      osc.stop(st + 0.19);
    }
  },

  escaped() {
    if (!this._ensureReady() || this.muted) return;
    const ac = this.ctx;
    const t = ac.currentTime;

    // Cool GTA heist-clear synth chord
    const chord = [293.66, 369.99, 440.00, 587.33];
    for (let i = 0; i < chord.length; i++) {
      const st = t + i * 0.06;
      const osc = ac.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(chord[i], st);
      const g = ac.createGain();
      g.gain.setValueAtTime(0.001, st);
      g.gain.linearRampToValueAtTime(0.16, st + 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.65);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(st);
      osc.stop(st + 0.68);
    }
  },

  wantedUp() {
    if (!this._ensureReady() || this.muted) return;
    const ac = this.ctx;
    const t = ac.currentTime;

    const notes = [220, 277.18];
    for (let i = 0; i < notes.length; i++) {
      const st = t + i * 0.09;
      const osc = ac.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(notes[i], st);
      const flt = ac.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.value = 1200;
      const g = ac.createGain();
      g.gain.setValueAtTime(0.20, st);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.24);
      osc.connect(flt);
      flt.connect(g);
      g.connect(this.sfxGain);
      osc.start(st);
      osc.stop(st + 0.25);
    }
  },

  reload() {
    if (!this._ensureReady() || this.muted) return;
    const ac = this.ctx;
    const t = ac.currentTime;

    // Mag release click + slide rack clack
    const clicks = [
      { delay: 0.0, f1: 780, f2: 340 },
      { delay: 0.24, f1: 540, f2: 960 },
      { delay: 0.44, f1: 1120, f2: 480 }
    ];
    for (const c of clicks) {
      const st = t + c.delay;
      const osc = ac.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(c.f1, st);
      osc.frequency.exponentialRampToValueAtTime(c.f2, st + 0.045);
      const g = ac.createGain();
      g.gain.setValueAtTime(0.13, st);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.055);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(st);
      osc.stop(st + 0.06);
    }
  },

  ui() {
    if (!this._ensureReady() || this.muted) return;
    const ac = this.ctx;
    const t = ac.currentTime;

    const osc = ac.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1180, t);
    osc.frequency.exponentialRampToValueAtTime(760, t + 0.038);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.042);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.045);
  }
};

// ============================================================================
// 2. DOM CREATION & UI STATE MANAGEMENT
// ============================================================================

const UIState = {
  domCreated: false,
  wired: false,
  ctx: null,
  actions: {},
  els: {},
  shopTab: 'all',
  postFXQuality: 'high',

  // HUD cached tracking to avoid redundant DOM writes
  lastCash: -1,
  lastLoot: -1,
  lastDistrictEn: '',
  districtFlashUntil: 0,
  hitmarkerTimer: null,
  bannerTimer: null,

  // Weapon wheel state
  wheelOpen: false,
  wheelSelectedIdx: 0,
  wheelCursorX: 0,
  wheelCursorY: 0,

  // Minimap offscreen static city cache
  mapCanvas: null,
  mapCtx: null,
  bakedCityCanvas: null,
  bakedWallCount: -1,
  radarScaleSmoothed: 1.22,
  copYawSign: 1,

  // Damage popup pool
  dmgPool: [],
  dmgPoolIdx: 0
};

const _projVec = new THREE.Vector3();
const _camFwd = new THREE.Vector3();

function polarToCartesian(cx, cy, r, deg) {
  const rad = (deg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeDonutSector(cx, cy, rIn, rOut, startDeg, endDeg) {
  const p1 = polarToCartesian(cx, cy, rOut, startDeg);
  const p2 = polarToCartesian(cx, cy, rOut, endDeg);
  const p3 = polarToCartesian(cx, cy, rIn, endDeg);
  const p4 = polarToCartesian(cx, cy, rIn, startDeg);
  const largeArc = endDeg - startDeg <= 180 ? '0' : '1';
  return [
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    `A ${rOut} ${rOut} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
    `A ${rIn} ${rIn} 0 ${largeArc} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
    'Z'
  ].join(' ');
}

function formatMoney(n) {
  const val = Math.max(0, Math.round(Number(n) || 0));
  return '$' + val.toLocaleString('en-US');
}

function escapeHTML(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatPromptHTML(text) {
  const safe = escapeHTML(text);
  return safe.replace(/\[([^\]]+)\]/g, '<span class="prompt-key">$1</span>');
}

export function createDOMStructure() {
  if (UIState.domCreated && document.getElementById('hud')) {
    return UIState.els;
  }

  // Build 5-slot radial weapon wheel SVG sectors + labels
  const wheelCx = 210;
  const wheelCy = 210;
  let wheelPathsHTML = '';
  let wheelLabelsHTML = '';
  for (let i = 0; i < WEAPONS.length; i++) {
    const centerDeg = -90 + i * 72;
    const startDeg = centerDeg - 34;
    const endDeg = centerDeg + 34;
    const d = describeDonutSector(wheelCx, wheelCy, 90, 194, startDeg, endDeg);
    const lblPos = polarToCartesian(wheelCx, wheelCy, 142, centerDeg);
    const w = WEAPONS[i];
    wheelPathsHTML += `<path class="wheel-sector" id="wheel-sec-${i}" data-slot="${i}" d="${d}"></path>`;
    wheelLabelsHTML += `
      <div class="wheel-slot-label" style="left:${lblPos.x.toFixed(1)}px; top:${lblPos.y.toFixed(1)}px;">
        <span class="wsl-num">[${w.slot}]</span>
        <span class="wsl-name">${w.shortName}</span>
        <span class="wsl-ammo" id="wheel-slot-ammo-${i}">${w.mag}/${w.maxRes}</span>
      </div>`;
  }

  const rootFrag = document.createElement('div');
  rootFrag.id = 'ui-root';
  rootFrag.innerHTML = `
    <!-- 1. LOADING OVERLAY -->
    <div id="loading-overlay">
      <div class="loading-inner">
        <div class="loading-kicker">WEBGL2 PBR OPEN-WORLD CRIME SIMULATOR</div>
        <div class="loading-logo">
          <span>LOS METRO</span>
          <span class="v-badge">V</span>
        </div>
        <div class="loading-bar-track">
          <div id="loading-bar-fill"></div>
        </div>
        <div class="loading-meta">
          <span id="loading-label">都市アセット・HDRI環境光を初期化中...</span>
          <span id="loading-pct">0%</span>
        </div>
      </div>
    </div>

    <!-- 2. FLOATING 3D->2D DAMAGE POP LAYER -->
    <div id="dmg-layer"></div>

    <!-- 3. GTA5-AUTHENTIC IN-GAME HUD -->
    <div id="hud" class="hidden">
      <!-- Center Crosshair & Hitmarker -->
      <div id="crosshair">
        <div class="ch-dot"></div>
        <div class="ch-tick ch-top"></div>
        <div class="ch-tick ch-bottom"></div>
        <div class="ch-tick ch-left"></div>
        <div class="ch-tick ch-right"></div>
      </div>
      <div id="hitmarker">
        <div class="hm-line hm-1"></div>
        <div class="hm-line hm-2"></div>
        <div class="hm-line hm-3"></div>
        <div class="hm-line hm-4"></div>
      </div>

      <!-- Bottom-Left 3D-Tilted LOS Radar & Vitals -->
      <div id="hud-bl">
        <div class="radar-quick-pills">
          <span>[P/ESC] ポーズ　[L] マップ凡例</span>
          <span id="hud-audio-pill">SFX: ON | BGM: OFF</span>
        </div>
        <div id="radar-tilt-box">
          <div id="radar-frame">
            <canvas id="minimap-canvas" width="472" height="332"></canvas>
            <div id="radar-evade-banner" class="hidden">
              <span>EVADING // 捜索網離脱中</span>
              <span id="radar-evade-sec"></span>
            </div>
            <div id="radar-gps-tag" class="hidden">
              <span>GPS: セーフハウスへ入金</span>
              <span id="radar-gps-dist">0m</span>
            </div>
          </div>
          <div id="vitals-strip">
            <div class="vital-seg" title="HP / 体力"><div id="bar-hp" class="vital-fill"></div></div>
            <div class="vital-seg" title="ARMOR / 防弾アーマー"><div id="bar-armor" class="vital-fill" style="width:0%"></div></div>
            <div class="vital-seg" title="STAMINA / NITRO"><div id="bar-stamina" class="vital-fill"></div></div>
          </div>
        </div>
      </div>

      <!-- Top-Right Wanted Stars, Cash & Weapon / Driving Cluster -->
      <div id="hud-tr">
        <div id="wanted-row" class="calm">
          <span class="wanted-star" id="star-1">★</span>
          <span class="wanted-star" id="star-2">★</span>
          <span class="wanted-star" id="star-3">★</span>
          <span class="wanted-star" id="star-4">★</span>
          <span class="wanted-star" id="star-5">★</span>
        </div>

        <div id="cash-stack">
          <div id="hud-cash">$5,000</div>
          <div id="hud-loot" class="hidden">+$0 未入金戦利品</div>
        </div>

        <!-- On-Foot Weapon Card -->
        <div id="weapon-card">
          <div class="wep-top-row">
            <span id="hud-weapon-name">9mm タクティカルピストル</span>
            <span id="hud-mk2-badge" class="hidden">MK II</span>
          </div>
          <div class="wep-ammo-row">
            <span id="hud-ammo-mag">15</span>
            <span id="hud-ammo-res">/ 180</span>
          </div>
          <div id="reload-bar-wrap" class="hidden">
            <div id="reload-bar-fill"></div>
          </div>
          <div id="weapon-pills">
            <div class="wep-slot-pill active" id="wep-pill-0">1 PISTOL</div>
            <div class="wep-slot-pill" id="wep-pill-1">2 SMG</div>
            <div class="wep-slot-pill" id="wep-pill-2">3 SHOT</div>
            <div class="wep-slot-pill" id="wep-pill-3">4 AR</div>
            <div class="wep-slot-pill" id="wep-pill-4">5 GL</div>
          </div>
        </div>

        <!-- Driving Telemetry Cluster -->
        <div id="driving-card" class="hidden">
          <div class="drv-header">
            <span id="hud-car-name">GROTTI TURISMO R</span>
            <div class="drv-status-cluster">
              <div id="hud-tire-diagram" class="tire-mini-grid" title="4輪タイヤ状態 (FL/FR/RL/RR)">
                <span class="tire-pip" id="hud-tire-0"></span>
                <span class="tire-pip" id="hud-tire-1"></span>
                <span class="tire-pip" id="hud-tire-2"></span>
                <span class="tire-pip" id="hud-tire-3"></span>
              </div>
              <div class="car-hp-mini" title="車両耐久度">
                <div id="hud-car-hp-fill"></div>
              </div>
            </div>
          </div>
          <div class="drv-gauge-row">
            <div class="rpm-arc-box">
              <svg id="rpm-svg" viewBox="0 0 128 74">
                <defs>
                  <linearGradient id="rpmGrad" x1="0%" y1="100%" x2="100%" y2="0%">
                    <stop offset="0%" stop-color="#22d3ee" />
                    <stop offset="68%" stop-color="#fbbf24" />
                    <stop offset="100%" stop-color="#ef4444" />
                  </linearGradient>
                </defs>
                <path class="rpm-track" d="M 14 64 A 50 50 0 0 1 114 64"></path>
                <path id="rpm-arc-fill" d="M 14 64 A 50 50 0 0 1 114 64"></path>
              </svg>
              <div class="rpm-center-label" id="hud-rpm-text">1,000 RPM</div>
            </div>
            <div class="drv-digital-box">
              <div class="drv-speed-line">
                <span id="hud-speed-kmh">0</span>
                <span class="drv-unit">KM/H</span>
              </div>
              <div class="drv-gear-row">
                <span id="hud-drive-cue" class="hidden">BRAKE</span>
                <span id="hud-gear">G1</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Bottom-Right GTA5 District & Time/Camera Callout -->
      <div id="hud-br">
        <div id="district-callout">
          <div id="hud-district-en">PILLBOX HILL</div>
          <div id="hud-district-jp">金融中心街</div>
        </div>
        <div id="env-status-pill">
          <span id="hud-time-label">GOLDEN // 夕暮れ</span>
          <span class="env-sep">|</span>
          <span id="hud-cam-label">CAM: 標準</span>
        </div>
      </div>

      <!-- Bottom-Center Heist Progress & Context Action Prompt -->
      <div id="hud-bottom-center">
        <div id="heist-progress-card" class="hidden">
          <div class="heist-prog-top">
            <span id="heist-prog-label">強盗進行中...</span>
            <span id="heist-prog-pct">0%</span>
          </div>
          <div class="heist-prog-track">
            <div id="heist-prog-fill"></div>
          </div>
        </div>
        <div id="interact-prompt" class="hidden"></div>
      </div>
    </div>

    <!-- 4. RADIAL 5-SLOT WEAPON WHEEL (#weapon-wheel) -->
    <div id="weapon-wheel" class="hidden">
      <div class="wheel-container">
        <svg id="wheel-svg" viewBox="0 0 420 420">
          ${wheelPathsHTML}
        </svg>
        ${wheelLabelsHTML}
        <div class="wheel-center-hub">
          <div id="wheel-hub-name">9mm タクティカルピストル</div>
          <div id="wheel-hub-ammo">15 / 180</div>
          <div class="wheel-stat-bars">
            <div class="wsb-row"><span>威力</span><div class="wsb-track"><div class="wsb-fill" id="wheel-stat-dmg" style="width:45%"></div></div></div>
            <div class="wsb-row"><span>連射</span><div class="wsb-track"><div class="wsb-fill" id="wheel-stat-rof" style="width:50%"></div></div></div>
            <div class="wsb-row"><span>精度</span><div class="wsb-track"><div class="wsb-fill" id="wheel-stat-acc" style="width:82%"></div></div></div>
          </div>
        </div>
      </div>
    </div>

    <!-- 5. TOAST STACK & CINEMATIC CENTER BANNER -->
    <div id="toast-stack"></div>
    <div id="center-banner">
      <div id="banner-title">HEIST COMPLETE</div>
      <div id="banner-sub">戦利品をセーフハウスへ持ち帰れ</div>
    </div>

    <!-- 6. CINEMATIC LIVE-3D TITLE SCREEN (#title-screen) -->
    <div id="title-screen">
      <div class="title-main-grid">
        <!-- Left Hero & CTA -->
        <div class="title-hero-col">
          <div class="title-studio-tag">LOS SANTOS METROPOLIS // REAL-TIME 3D</div>
          <div class="title-emblem">
            <div class="title-emblem-row">
              <span class="title-emblem-main">LOS METRO</span>
              <span class="title-emblem-v">V</span>
            </div>
          </div>
          <p class="title-subtitle">
            黄金の夕陽が照らす720m×720mの超高密度メトロポリス。<br/>
            パシフィック銀行、宝石店、現金輸送車を襲撃し、裏路地を駆け抜けて警察包囲網を突破せよ。
          </p>

          <div class="title-account-strip">
            <div class="account-block">
              <span class="account-label">MAZE BANK // 口座残高</span>
              <span id="title-bank-cash">$5,000</span>
            </div>
            <div class="account-divider"></div>
            <div class="account-perks">
              <span id="title-perk-mk2">武器仕様: 標準モデル</span>
              <span id="title-perk-cars">ガレージ解禁車両: 2 / 5 台</span>
            </div>
          </div>

          <div class="title-cta-group">
            <button id="btn-start-game" class="btn-primary-play" type="button">
              <span>街へ出る // PLAY</span>
              <span class="btn-play-arrow">ENTER LOS METRO ▶</span>
            </button>
            <div class="title-sub-btns">
              <button id="btn-title-legend" class="btn-glass" type="button">🗺️ マップ＆強盗ターゲット</button>
              <button id="btn-title-settings" class="btn-glass" type="button">⚙️ 環境・映像・音声設定</button>
            </div>
          </div>
        </div>

        <!-- Right Compact 8-Target Heist Guide Card -->
        <div class="title-heist-card">
          <div class="heist-card-header">
            <span class="heist-card-title">HEIST GUIDE // 8大強盗ターゲット</span>
            <span class="heist-card-badge">8 TARGETS</span>
          </div>
          <div class="heist-target-grid">
            <div class="heist-target-item" style="--item-col:#fbbf24">
              <span class="heist-target-name">① パシフィック標準銀行</span>
              <span class="heist-target-desc">中央(2,2)｜金庫に熱溶断ドリル設置＆金塊強奪の最大報酬ヤマ</span>
            </div>
            <div class="heist-target-item" style="--item-col:#e879f9">
              <span class="heist-target-name">② ヴァンジリコ宝石店</span>
              <span class="heist-target-desc">(2,3)・(3,2)｜防犯ガラスケースを銃撃粉砕し高級宝飾品を回収</span>
            </div>
            <div class="heist-target-item" style="--item-col:#c084fc">
              <span class="heist-target-name">③ 高級質屋＆時計店</span>
              <span class="heist-target-desc">(2,1)・(4,1)｜ショーケース破壊で限定クロノグラフを強奪</span>
            </div>
            <div class="heist-target-item" style="--item-col:#f43f5e">
              <span class="heist-target-name">④ テキーラ・ラ・クラブ</span>
              <span class="heist-target-desc">西(0,2)｜ネオンバー威嚇＋奥のVIPラウンジ隠し金庫強奪</span>
            </div>
            <div class="heist-target-item" style="--item-col:#fb923c">
              <span class="heist-target-name">⑤ 24/7 スーパーマーケット</span>
              <span class="heist-target-desc">市内3店舗｜店員に銃を向けて威嚇しレジ現金を素早く回収</span>
            </div>
            <div class="heist-target-item" style="--item-col:#f97316">
              <span class="heist-target-name">⑥ RON ガソリンスタンド</span>
              <span class="heist-target-desc">(3,1)・(0,4)｜レジ強盗可能・屋外給油機は大爆発するため要注意</span>
            </div>
            <div class="heist-target-item" style="--item-col:#38bdf8">
              <span class="heist-target-name">⑦ 24H レトロダイナー</span>
              <span class="heist-target-desc">(1,1)・(4,3)｜カウンター強盗で逃走資金を稼げる手軽な標的</span>
            </div>
            <div class="heist-target-item" style="--item-col:#22d3ee">
              <span class="heist-target-name">⑧ 現金輸送車 (装甲バン)</span>
              <span class="heist-target-desc">幹線道路巡回｜後部扉・車体を攻撃しドロップする現金袋を強奪</span>
            </div>
          </div>
          <div class="heist-tip-footer">
            💡 <strong>戦術の極意:</strong> 強奪した「未入金戦利品」は<strong>セーフハウス</strong>へ持ち帰ると口座に安全入金！手配中は<strong>幅8.8mの裏路地</strong>へ飛び込み警察の視界コーン(LOS)から離脱せよ。
          </div>
        </div>
      </div>

      <!-- Bottom Keybind Strip -->
      <div id="title-keybinds">
        <span class="kb-pill"><span class="kb-key">WASD</span> 移動 / 運転</span>
        <span class="kb-pill"><span class="kb-key">F</span> 乗車/降車</span>
        <span class="kb-pill"><span class="kb-key">E</span> 強盗/ドリル/店</span>
        <span class="kb-pill"><span class="kb-key">Q / TAB</span> 武器ホイール</span>
        <span class="kb-pill"><span class="kb-key">SPACE</span> ジャンプ/ドリフト</span>
        <span class="kb-pill"><span class="kb-key">SHIFT</span> ダッシュ/ニトロ</span>
        <span class="kb-pill"><span class="kb-key">V</span> カメラ切替</span>
        <span class="kb-pill"><span class="kb-key">T</span> 時間帯切替</span>
        <span class="kb-pill"><span class="kb-key">B</span> BGM</span>
        <span class="kb-pill"><span class="kb-key">M</span> 音声</span>
      </div>
    </div>

    <!-- 7. AMMU-NATION & GARAGE SHOP MODAL (#shop-modal) -->
    <div id="shop-modal" class="modal-backdrop hidden">
      <div class="modal-window">
        <div class="modal-header">
          <div class="modal-title-group">
            <span class="modal-kicker">UNDERGROUND ARMS &amp; LUXURY MOTORSPORT</span>
            <span class="modal-title">アミュネーション ＆ ガレージショップ</span>
          </div>
          <div class="modal-header-right">
            <span class="modal-cash-pill" id="shop-cash-display">$5,000</span>
            <button id="btn-close-shop" class="btn-close-modal" type="button">閉じる [ESC]</button>
          </div>
        </div>
        <div class="modal-body">
          <div class="shop-tabs">
            <button class="shop-tab-btn active" data-shop-tab="all" type="button">すべて表示 // ALL</button>
            <button class="shop-tab-btn" data-shop-tab="weapons" type="button">武器・弾薬・アーマー // AMMU-NATION</button>
            <button class="shop-tab-btn" data-shop-tab="cars" type="button">車両購入＆配車 // GARAGE</button>
          </div>

          <div id="shop-sec-weapons">
            <div class="shop-section-title">TACTICAL GEAR &amp; MK2 UPGRADE // 武装・防具・弾薬</div>
            <div class="shop-cards-grid" id="shop-weapons-grid">
              <div class="shop-card">
                <div>
                  <div class="sc-title">🛡️ ヘビー防弾アーマー補充</div>
                  <div class="sc-desc">SWAT突入部隊の銃撃を吸収するタクティカル・ボディアーマーを100%まで即時装着します。</div>
                </div>
                <button id="btn-buy-armor" class="btn-shop-buy" type="button">アーマー購入 ($1,500)</button>
              </div>
              <div class="shop-card">
                <div>
                  <div class="sc-title">弹 全武器マガジン＆予備弾薬フル補充</div>
                  <div class="sc-desc">ピストル・SMG・ショットガン・カービン・グレネードランチャー全5種の弾薬を最大まで補充。</div>
                </div>
                <button id="btn-buy-ammo" class="btn-shop-buy" type="button">全弾薬フル補充 ($1,200)</button>
              </div>
              <div class="shop-card featured">
                <div>
                  <div class="sc-title">⚡ Mk2 カスタム武器アップグレード</div>
                  <div class="sc-desc">強化ライフリング＆高威力弾頭を導入し、全銃器のダメージと制圧力を恒久的に大幅強化！</div>
                </div>
                <button id="btn-buy-mk2" class="btn-shop-buy gold-mode" type="button">Mk2改造を導入 ($45,000)</button>
              </div>
            </div>
          </div>

          <div id="shop-sec-cars">
            <div class="shop-section-title">EXECUTIVE GARAGE // スーパーカー・装甲車アンロック＆即時配車</div>
            <div class="shop-cards-grid" id="shop-cars-grid"></div>
          </div>
        </div>
      </div>
    </div>

    <!-- 8. MAP LEGEND & TACTICAL GUIDE MODAL (#legend-modal) -->
    <div id="legend-modal" class="modal-backdrop hidden">
      <div class="modal-window">
        <div class="modal-header">
          <div class="modal-title-group">
            <span class="modal-kicker">LOS SANTOS SATELLITE RADAR &amp; HEIST INTEL</span>
            <span class="modal-title">ミニマップ施設凡例 ＆ 逃走戦術ガイド</span>
          </div>
          <div class="modal-header-right">
            <button id="btn-close-legend" class="btn-close-modal" type="button">閉じる [ESC]</button>
          </div>
        </div>
        <div class="modal-body">
          <div class="legend-grid">
            <div class="legend-row">
              <div class="legend-dot" style="background:#34d399"></div>
              <div><div class="sc-title">セーフハウス (SAFEHOUSE)</div><div class="sc-desc">未入金戦利品を口座へ安全に保管・車両ガレージ拠点</div></div>
            </div>
            <div class="legend-row">
              <div class="legend-dot" style="background:#fbbf24"></div>
              <div><div class="sc-title">パシフィック標準銀行 (BANK)</div><div class="sc-desc">ブロック(2,2)｜サーマルドリルで金庫室を突破せよ</div></div>
            </div>
            <div class="legend-row">
              <div class="legend-dot" style="background:#e879f9"></div>
              <div><div class="sc-title">宝石店・高級質屋・VIP金庫</div><div class="sc-desc">ガラスケース破壊・高額ジュエリー＆高級時計強奪</div></div>
            </div>
            <div class="legend-row">
              <div class="legend-dot" style="background:#fb923c"></div>
              <div><div class="sc-title">コンビニ・GS・ダイナー・クラブ</div><div class="sc-desc">[E] または銃の威嚇でレジから素早く現金を強奪</div></div>
            </div>
            <div class="legend-row">
              <div class="legend-dot" style="background:#f87171"></div>
              <div><div class="sc-title">アミュネーション (GUN SHOP)</div><div class="sc-desc">(1,4)・(5,1)｜弾薬・防弾アーマー・Mk2武器強化・配車</div></div>
            </div>
            <div class="legend-row">
              <div class="legend-dot" style="background:#38bdf8"></div>
              <div><div class="sc-title">LSカスタム (REPAIR &amp; RESPRAY)</div><div class="sc-desc">車両の即時全修理＆ボディ再塗装・手配軽減</div></div>
            </div>
            <div class="legend-row">
              <div class="legend-dot" style="background:#22d3ee"></div>
              <div><div class="sc-title">グルッペ・ゼクス現金輸送車</div><div class="sc-desc">市内道路を巡回する高耐久バン。破壊して現金袋を回収</div></div>
            </div>
            <div class="legend-row">
              <div class="legend-dot" style="background:linear-gradient(135deg,#ef4444,#3b82f6)"></div>
              <div><div class="sc-title">警察視界コーン (LOS) ＆ ヘリ</div><div class="sc-desc">赤青の扇形視界から外れて裏路地に潜伏すると手配解除！</div></div>
            </div>
          </div>
          <div class="heist-tip-footer">
            🏎️ <strong>ドライビング物理のコツ:</strong> 高速のままノーブレーキで交差点に進入するとフロントが外へ膨らむアンダーステアが発生します。コーナー手前で <strong>[S] ブレーキ</strong> を踏んでフロント荷重を作ってからステアを切るか、<strong>[SPACE] サイドブレーキ</strong> で華麗にドリフトして8.8m裏路地へ滑り込みましょう！
          </div>
        </div>
      </div>
    </div>

    <!-- 9. PAUSE / GRAPHICS & TIME SETTINGS MODAL (#pause-modal) -->
    <div id="pause-modal" class="modal-backdrop hidden">
      <div class="modal-window compact">
        <div class="modal-header">
          <div class="modal-title-group">
            <span class="modal-kicker">SYSTEM &amp; ENVIRONMENT CONTROL</span>
            <span class="modal-title">ポーズ ＆ グラフィック・時間帯設定</span>
          </div>
          <div class="modal-header-right">
            <button id="btn-close-pause" class="btn-close-modal" type="button">再開 [ESC]</button>
          </div>
        </div>
        <div class="modal-body">
          <div class="settings-group">
            <span class="settings-label">TIME OF DAY // 時間帯・天候ライティング ([T]キー)</span>
            <div class="segmented-row" id="pause-time-group">
              <button class="seg-btn active" data-time="golden" type="button">🌅 夕暮れ (GOLDEN)</button>
              <button class="seg-btn" data-time="noon" type="button">☀️ 真昼 (NOON)</button>
              <button class="seg-btn" data-time="dusk" type="button">🌆 黄昏 (DUSK)</button>
              <button class="seg-btn" data-time="night" type="button">🌃 深夜 (NIGHT)</button>
            </div>
          </div>

          <div class="settings-group">
            <span class="settings-label">POST-FX QUALITY // ポストプロセス映像品質</span>
            <div class="segmented-row" id="pause-fx-group">
              <button class="seg-btn active" data-fx="high" type="button">ULTRA (GTAO+Bloom)</button>
              <button class="seg-btn" data-fx="medium" type="button">HIGH (Bloom+SMAA)</button>
              <button class="seg-btn" data-fx="low" type="button">PERFORMANCE (60FPS優先)</button>
            </div>
          </div>

          <div class="settings-group">
            <span class="settings-label">CAMERA &amp; AUDIO // カメラ視点 ＆ サウンド</span>
            <div class="segmented-row">
              <button id="btn-pause-cam" class="seg-btn" type="button">🎥 カメラ切替 [V]</button>
              <button id="btn-pause-bgm" class="seg-btn" type="button">🎵 BGM: OFF [B]</button>
              <button id="btn-pause-mute" class="seg-btn" type="button">🔊 音声: ON [M]</button>
            </div>
          </div>

          <div class="settings-group">
            <button id="btn-pause-legend" class="btn-glass" type="button">🗺️ ミニマップ施設凡例＆強盗ガイドを開く</button>
          </div>

          <div class="pause-footer-actions">
            <button id="btn-resume-game" class="btn-shop-buy" type="button">ゲーム再開 // RESUME</button>
            <button id="btn-return-title" class="btn-glass" type="button">タイトル画面へ戻る</button>
          </div>
        </div>
      </div>
    </div>

    <!-- 10. CINEMATIC SLOW-MO WASTED / BUSTED OVERLAY (#fail-screen) -->
    <div id="fail-screen" class="hidden">
      <div class="fail-banner-band">
        <div id="fail-title">WASTED</div>
        <div id="fail-sub">致命傷を負って倒れた — 未入金の戦利品を失った</div>
        <button id="btn-respawn" type="button">病院前から復帰する // RESPAWN [ENTER]</button>
      </div>
    </div>
  `;

  document.body.appendChild(rootFrag);

  // Cache key DOM elements for zero-lookup 60fps updates
  const $ = (id) => document.getElementById(id);
  UIState.els = {
    loadingOverlay: $('loading-overlay'),
    loadingBarFill: $('loading-bar-fill'),
    loadingLabel: $('loading-label'),
    loadingPct: $('loading-pct'),

    dmgLayer: $('dmg-layer'),
    hud: $('hud'),
    crosshair: $('crosshair'),
    hitmarker: $('hitmarker'),

    radarTiltBox: $('radar-tilt-box'),
    minimapCanvas: $('minimap-canvas'),
    radarEvadeBanner: $('radar-evade-banner'),
    radarEvadeSec: $('radar-evade-sec'),
    radarGpsTag: $('radar-gps-tag'),
    radarGpsDist: $('radar-gps-dist'),
    hudAudioPill: $('hud-audio-pill'),

    barHp: $('bar-hp'),
    barArmor: $('bar-armor'),
    barStamina: $('bar-stamina'),

    wantedRow: $('wanted-row'),
    stars: [$('star-1'), $('star-2'), $('star-3'), $('star-4'), $('star-5')],
    hudCash: $('hud-cash'),
    hudLoot: $('hud-loot'),

    weaponCard: $('weapon-card'),
    hudWeaponName: $('hud-weapon-name'),
    hudMk2Badge: $('hud-mk2-badge'),
    hudAmmoMag: $('hud-ammo-mag'),
    hudAmmoRes: $('hud-ammo-res'),
    reloadBarWrap: $('reload-bar-wrap'),
    reloadBarFill: $('reload-bar-fill'),
    wepPills: [
      $('wep-pill-0'),
      $('wep-pill-1'),
      $('wep-pill-2'),
      $('wep-pill-3'),
      $('wep-pill-4')
    ],

    drivingCard: $('driving-card'),
    hudCarName: $('hud-car-name'),
    hudCarHpFill: $('hud-car-hp-fill'),
    hudTires: [$('hud-tire-0'), $('hud-tire-1'), $('hud-tire-2'), $('hud-tire-3')],
    rpmArcFill: $('rpm-arc-fill'),
    hudRpmText: $('hud-rpm-text'),
    hudSpeedKmh: $('hud-speed-kmh'),
    hudDriveCue: $('hud-drive-cue'),
    hudGear: $('hud-gear'),

    districtCallout: $('district-callout'),
    hudDistrictEn: $('hud-district-en'),
    hudDistrictJp: $('hud-district-jp'),
    hudTimeLabel: $('hud-time-label'),
    hudCamLabel: $('hud-cam-label'),

    heistProgressCard: $('heist-progress-card'),
    heistProgLabel: $('heist-prog-label'),
    heistProgPct: $('heist-prog-pct'),
    heistProgFill: $('heist-prog-fill'),
    interactPrompt: $('interact-prompt'),

    weaponWheel: $('weapon-wheel'),
    wheelSectors: [0, 1, 2, 3, 4].map((i) => $(`wheel-sec-${i}`)),
    wheelSlotAmmos: [0, 1, 2, 3, 4].map((i) => $(`wheel-slot-ammo-${i}`)),
    wheelHubName: $('wheel-hub-name'),
    wheelHubAmmo: $('wheel-hub-ammo'),
    wheelStatDmg: $('wheel-stat-dmg'),
    wheelStatRof: $('wheel-stat-rof'),
    wheelStatAcc: $('wheel-stat-acc'),

    toastStack: $('toast-stack'),
    centerBanner: $('center-banner'),
    bannerTitle: $('banner-title'),
    bannerSub: $('banner-sub'),

    titleScreen: $('title-screen'),
    titleBankCash: $('title-bank-cash'),
    titlePerkMk2: $('title-perk-mk2'),
    titlePerkCars: $('title-perk-cars'),
    btnStartGame: $('btn-start-game'),
    btnTitleLegend: $('btn-title-legend'),
    btnTitleSettings: $('btn-title-settings'),

    shopModal: $('shop-modal'),
    shopCashDisplay: $('shop-cash-display'),
    shopSecWeapons: $('shop-sec-weapons'),
    shopSecCars: $('shop-sec-cars'),
    shopCarsGrid: $('shop-cars-grid'),
    btnCloseShop: $('btn-close-shop'),
    btnBuyArmor: $('btn-buy-armor'),
    btnBuyAmmo: $('btn-buy-ammo'),
    btnBuyMk2: $('btn-buy-mk2'),

    legendModal: $('legend-modal'),
    btnCloseLegend: $('btn-close-legend'),

    pauseModal: $('pause-modal'),
    btnClosePause: $('btn-close-pause'),
    btnPauseCam: $('btn-pause-cam'),
    btnPauseBgm: $('btn-pause-bgm'),
    btnPauseMute: $('btn-pause-mute'),
    btnPauseLegend: $('btn-pause-legend'),
    btnResumeGame: $('btn-resume-game'),
    btnReturnTitle: $('btn-return-title'),

    failScreen: $('fail-screen'),
    failTitle: $('fail-title'),
    failSub: $('fail-sub'),
    btnRespawn: $('btn-respawn')
  };

  UIState.mapCanvas = UIState.els.minimapCanvas;
  UIState.mapCtx = UIState.mapCanvas ? UIState.mapCanvas.getContext('2d') : null;

  // Pre-allocate reusable floating damage popup elements
  UIState.dmgPool = [];
  for (let i = 0; i < 24; i++) {
    const d = document.createElement('div');
    d.className = 'dmg-pop hidden';
    UIState.els.dmgLayer.appendChild(d);
    UIState.dmgPool.push(d);
  }

  // Render initial car catalog cards inside shop
  buildShopCarCards();

  UIState.domCreated = true;
  return UIState.els;
}

// ============================================================================
// 3. LOADING OVERLAY CONTROLS
// ============================================================================

export function setLoadingProgress(pct, label) {
  if (!UIState.domCreated) createDOMStructure();
  const clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  if (UIState.els.loadingBarFill) {
    UIState.els.loadingBarFill.style.width = `${clamped}%`;
  }
  if (UIState.els.loadingPct) {
    UIState.els.loadingPct.textContent = `${clamped}%`;
  }
  if (label && UIState.els.loadingLabel) {
    UIState.els.loadingLabel.textContent = label;
  }
}

export function hideLoadingOverlay() {
  if (!UIState.domCreated) createDOMStructure();
  const ov = UIState.els.loadingOverlay;
  if (!ov) return;
  ov.classList.add('fade-out');
  setTimeout(() => {
    ov.classList.add('hidden');
  }, 480);
}

// ============================================================================
// 4. SHOP, PAUSE, LEGEND & FAIL SCREEN HELPERS + UI WIRING (initUI)
// ============================================================================

const PLAYABLE_CAR_IDS = ['turismo', 'comet', 'tuner', 'kuruma', 'hyper', 'suv', 'sedan'];

function isCarUnlocked(saveData, spec) {
  if (!spec || spec.price <= 0) return true;
  const ul = saveData?.unlockedCars;
  if (!ul) return false;
  if (Array.isArray(ul)) return ul.includes(spec.id);
  if (ul instanceof Set) return ul.has(spec.id);
  if (typeof ul === 'object') return !!ul[spec.id];
  return false;
}

function getAvailableCash(ctx) {
  const bank = ctx?.saveData?.bankCash;
  const pCash = ctx?.player?.cash;
  if (typeof bank === 'number' && typeof pCash === 'number' && bank !== pCash) {
    return bank + pCash;
  }
  if (typeof bank === 'number') return bank;
  if (typeof pCash === 'number') return pCash;
  return 5000;
}

function buildShopCarCards() {
  const grid = UIState.els.shopCarsGrid;
  if (!grid) return;
  let html = '';
  for (const id of PLAYABLE_CAR_IDS) {
    const s = CAR_SPECS[id];
    if (!s) continue;
    const spdPct = Math.min(100, Math.round((s.maxSpd / 78) * 100));
    const accPct = Math.min(100, Math.round((s.accel / 46) * 100));
    const hpPct = Math.min(100, Math.round((s.hp / 340) * 100));
    const swatch = '#' + s.col.toString(16).padStart(6, '0');
    html += `
      <div class="shop-card" data-car-card="${s.id}">
        <div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span class="sc-title">${escapeHTML(s.name)}</span>
            <span style="width:14px;height:14px;border-radius:50%;background:${swatch};border:1px solid rgba(255,255,255,0.5);flex-shrink:0;"></span>
          </div>
          <div class="car-spec-bars">
            <div class="csb-row"><span>最高速</span><div class="csb-track"><div class="csb-fill" style="width:${spdPct}%"></div></div></div>
            <div class="csb-row"><span>加速力</span><div class="csb-track"><div class="csb-fill" style="width:${accPct}%"></div></div></div>
            <div class="csb-row"><span>装甲値</span><div class="csb-track"><div class="csb-fill" style="width:${hpPct}%"></div></div></div>
          </div>
        </div>
        <button class="btn-shop-buy" data-buy-car="${s.id}" type="button">
          ${s.price > 0 ? `アンロック＆配車 (${formatMoney(s.price)})` : '目の前に配車 // SPAWN (無料)'}
        </button>
      </div>`;
  }
  grid.innerHTML = html;
}

export function refreshShopModal(ctx = UIState.ctx) {
  if (!UIState.domCreated) return;
  const cash = getAvailableCash(ctx);
  const save = ctx?.saveData || {};
  const P = ctx?.player || {};

  if (UIState.els.shopCashDisplay) {
    UIState.els.shopCashDisplay.textContent = formatMoney(cash);
  }

  // Armor button
  if (UIState.els.btnBuyArmor) {
    const fullArmor = (P.armor ?? 0) >= (P.maxArmor ?? 100);
    UIState.els.btnBuyArmor.textContent = fullArmor
      ? '防弾アーマー満タン // FULL'
      : 'アーマー購入 ($1,500)';
    UIState.els.btnBuyArmor.disabled = fullArmor;
  }

  // Mk2 Upgrade button
  if (UIState.els.btnBuyMk2) {
    const hasMk2 = !!(save.weaponMk2 || P.weaponMk2);
    UIState.els.btnBuyMk2.textContent = hasMk2
      ? 'MK II 導入済み // EQUIPPED'
      : 'Mk2改造を導入 ($45,000)';
    UIState.els.btnBuyMk2.disabled = hasMk2;
  }

  // Car buttons
  if (UIState.els.shopCarsGrid) {
    const btns = UIState.els.shopCarsGrid.querySelectorAll('[data-buy-car]');
    btns.forEach((btn) => {
      const id = btn.getAttribute('data-buy-car');
      const spec = CAR_SPECS[id];
      if (!spec) return;
      const unlocked = isCarUnlocked(save, spec);
      if (unlocked) {
        btn.textContent = '目の前に配車 // SPAWN';
        btn.classList.add('spawn-mode');
      } else {
        btn.textContent = `購入して配車 (${formatMoney(spec.price)})`;
        btn.classList.remove('spawn-mode');
      }
    });
  }

  // Tab visibility
  const tab = UIState.shopTab || 'all';
  if (UIState.els.shopSecWeapons) {
    UIState.els.shopSecWeapons.classList.toggle('hidden', tab === 'cars');
  }
  if (UIState.els.shopSecCars) {
    UIState.els.shopSecCars.classList.toggle('hidden', tab === 'weapons');
  }
  document.querySelectorAll('.shop-tab-btn').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-shop-tab') === tab);
  });
}

export function openShopModal(ctx = UIState.ctx, tab = 'all') {
  if (!UIState.domCreated) createDOMStructure();
  if (ctx) UIState.ctx = ctx;
  UIState.shopTab = tab || 'all';
  refreshShopModal(UIState.ctx);
  UIState.els.shopModal?.classList.remove('hidden');
  if (document.pointerLockElement && document.exitPointerLock) {
    try { document.exitPointerLock(); } catch (_e) {}
  }
}

export function closeShopModal() {
  UIState.els.shopModal?.classList.add('hidden');
}

export function openLegendModal() {
  if (!UIState.domCreated) createDOMStructure();
  UIState.els.legendModal?.classList.remove('hidden');
  if (document.pointerLockElement && document.exitPointerLock) {
    try { document.exitPointerLock(); } catch (_e) {}
  }
}

export function closeLegendModal() {
  UIState.els.legendModal?.classList.add('hidden');
}

export function openPauseModal(ctx = UIState.ctx) {
  if (!UIState.domCreated) createDOMStructure();
  if (ctx) UIState.ctx = ctx;
  syncPauseButtons(UIState.ctx);
  UIState.els.pauseModal?.classList.remove('hidden');
  if (document.pointerLockElement && document.exitPointerLock) {
    try { document.exitPointerLock(); } catch (_e) {}
  }
}

export function closePauseModal() {
  UIState.els.pauseModal?.classList.add('hidden');
}

export function showFailScreen(kind = 'wasted', subText = '', ctx = UIState.ctx) {
  if (!UIState.domCreated) createDOMStructure();
  const isBusted = String(kind).toLowerCase() === 'busted';
  const el = UIState.els.failScreen;
  if (!el) return;
  el.classList.toggle('busted-theme', isBusted);
  if (UIState.els.failTitle) {
    UIState.els.failTitle.textContent = isBusted ? 'BUSTED' : 'WASTED';
  }
  if (UIState.els.failSub) {
    UIState.els.failSub.textContent =
      subText ||
      (isBusted
        ? 'LSPDに包囲・逮捕された — 未入金の戦利品と違法弾薬が押収された'
        : '致命傷を負って倒れた — 救急搬送され未入金の戦利品を失った');
  }
  if (UIState.els.btnRespawn) {
    UIState.els.btnRespawn.textContent = isBusted
      ? '警察署前から復帰する // RESPAWN [ENTER]'
      : '病院前から復帰する // RESPAWN [ENTER]';
  }
  el.classList.remove('hidden');
  if (document.pointerLockElement && document.exitPointerLock) {
    try { document.exitPointerLock(); } catch (_e) {}
  }
}

export function hideFailScreen() {
  UIState.els.failScreen?.classList.add('hidden');
}

export function syncTitleScreenStats(ctx = UIState.ctx) {
  if (!UIState.domCreated) return;
  const save = ctx?.saveData || {};
  const cash = getAvailableCash(ctx);
  if (UIState.els.titleBankCash) {
    UIState.els.titleBankCash.textContent = formatMoney(cash);
  }
  if (UIState.els.titlePerkMk2) {
    UIState.els.titlePerkMk2.textContent = save.weaponMk2
      ? '武器仕様: ⚡ MK II カスタム導入済'
      : '武器仕様: 標準モデル (アミュネーションで強化可)';
  }
  if (UIState.els.titlePerkCars) {
    const premiumSpecs = ['turismo', 'comet', 'tuner', 'kuruma', 'hyper'];
    let owned = 0;
    for (const id of premiumSpecs) {
      if (isCarUnlocked(save, CAR_SPECS[id])) owned++;
    }
    UIState.els.titlePerkCars.textContent = `スポーツ＆装甲車解禁: ${owned} / ${premiumSpecs.length} 台`;
  }
}

function syncPauseButtons(ctx = UIState.ctx) {
  const curTime = ctx?.timePreset || 'golden';
  document.querySelectorAll('#pause-time-group .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-time') === curTime);
  });
  document.querySelectorAll('#pause-fx-group .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-fx') === UIState.postFXQuality);
  });
  if (UIState.els.btnPauseBgm) {
    UIState.els.btnPauseBgm.textContent = `🎵 BGM: ${AudioFX.bgmEnabled ? 'ON' : 'OFF'} [B]`;
    UIState.els.btnPauseBgm.classList.toggle('active', AudioFX.bgmEnabled);
  }
  if (UIState.els.btnPauseMute) {
    UIState.els.btnPauseMute.textContent = `${AudioFX.muted ? '🔇 音声: MUTE' : '🔊 音声: ON'} [M]`;
    UIState.els.btnPauseMute.classList.toggle('active', !AudioFX.muted);
  }
}

export function initUI(ctx, actions = {}) {
  createDOMStructure();
  UIState.ctx = ctx;
  UIState.actions = actions || {};

  // Expose convenient UI hooks onto ctx.ui and ctx.callbacks if desired by main.js
  if (ctx) {
    ctx.ui = {
      openShop: (tab = 'all') => openShopModal(ctx, tab),
      closeShop: () => closeShopModal(),
      refreshShop: () => refreshShopModal(ctx),
      openLegend: () => openLegendModal(),
      closeLegend: () => closeLegendModal(),
      openPause: () => openPauseModal(ctx),
      closePause: () => closePauseModal(),
      showFail: (kind, sub) => showFailScreen(kind, sub, ctx),
      hideFail: () => hideFailScreen(),
      syncTitle: () => syncTitleScreenStats(ctx)
    };
    if (ctx.callbacks) {
      if (!ctx.callbacks.addToast) ctx.callbacks.addToast = addToast;
      if (!ctx.callbacks.showBanner) ctx.callbacks.showBanner = showBanner;
      if (!ctx.callbacks.popDmg) ctx.callbacks.popDmg = (pos, txt, cls) => popDmg(pos, ctx.camera, txt, cls);
      if (!ctx.callbacks.triggerHitmarker) ctx.callbacks.triggerHitmarker = triggerHitmarker;
      if (!ctx.callbacks.openShop) ctx.callbacks.openShop = (tab) => openShopModal(ctx, tab);
    }
  }

  syncTitleScreenStats(ctx);
  refreshShopModal(ctx);
  syncPauseButtons(ctx);

  if (UIState.wired) return ctx?.ui;
  UIState.wired = true;

  const E = UIState.els;

  // Title Screen CTA & Sub Buttons
  E.btnStartGame?.addEventListener('click', () => {
    AudioFX.init();
    AudioFX.ui();
    E.titleScreen?.classList.add('hidden');
    E.hud?.classList.remove('hidden');
    UIState.actions.startGame?.();
  });

  E.btnTitleLegend?.addEventListener('click', () => {
    AudioFX.init();
    AudioFX.ui();
    openLegendModal();
  });

  E.btnTitleSettings?.addEventListener('click', () => {
    AudioFX.init();
    AudioFX.ui();
    openPauseModal(UIState.ctx);
  });

  // Shop Modal Controls
  E.btnCloseShop?.addEventListener('click', () => {
    AudioFX.ui();
    closeShopModal();
    UIState.actions.closeShop?.();
  });

  document.querySelectorAll('.shop-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      AudioFX.ui();
      UIState.shopTab = btn.getAttribute('data-shop-tab') || 'all';
      refreshShopModal(UIState.ctx);
    });
  });

  E.btnBuyArmor?.addEventListener('click', () => {
    AudioFX.ui();
    UIState.actions.buyArmor?.();
    refreshShopModal(UIState.ctx);
    syncTitleScreenStats(UIState.ctx);
  });

  E.btnBuyAmmo?.addEventListener('click', () => {
    AudioFX.ui();
    UIState.actions.buyAmmo?.();
    refreshShopModal(UIState.ctx);
    syncTitleScreenStats(UIState.ctx);
  });

  E.btnBuyMk2?.addEventListener('click', () => {
    AudioFX.ui();
    UIState.actions.buyWeaponUpgrade?.();
    refreshShopModal(UIState.ctx);
    syncTitleScreenStats(UIState.ctx);
  });

  E.shopCarsGrid?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-buy-car]');
    if (!btn) return;
    const carId = btn.getAttribute('data-buy-car');
    AudioFX.ui();
    UIState.actions.buyOrSpawnCar?.(carId);
    refreshShopModal(UIState.ctx);
    syncTitleScreenStats(UIState.ctx);
  });

  // Legend Modal Close
  E.btnCloseLegend?.addEventListener('click', () => {
    AudioFX.ui();
    closeLegendModal();
  });

  // Pause & Settings Modal Controls
  E.btnClosePause?.addEventListener('click', () => {
    AudioFX.ui();
    closePauseModal();
    if (E.titleScreen?.classList.contains('hidden')) {
      UIState.actions.resumeGame?.();
    }
  });

  E.btnResumeGame?.addEventListener('click', () => {
    AudioFX.ui();
    closePauseModal();
    if (E.titleScreen?.classList.contains('hidden')) {
      UIState.actions.resumeGame?.();
    }
  });

  E.btnReturnTitle?.addEventListener('click', () => {
    AudioFX.ui();
    closePauseModal();
    closeShopModal();
    hideFailScreen();
    E.hud?.classList.add('hidden');
    E.titleScreen?.classList.remove('hidden');
    syncTitleScreenStats(UIState.ctx);
    UIState.actions.returnToTitle?.();
  });

  E.btnPauseLegend?.addEventListener('click', () => {
    AudioFX.ui();
    openLegendModal();
  });

  document.querySelectorAll('#pause-time-group .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.getAttribute('data-time');
      if (!preset) return;
      AudioFX.ui();
      if (UIState.ctx) UIState.ctx.timePreset = preset;
      UIState.actions.setTimeOfDay?.(preset);
      syncPauseButtons(UIState.ctx);
    });
  });

  document.querySelectorAll('#pause-fx-group .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const q = btn.getAttribute('data-fx') || 'high';
      AudioFX.ui();
      UIState.postFXQuality = q;
      UIState.actions.setPostFXQuality?.(q);
      syncPauseButtons(UIState.ctx);
    });
  });

  E.btnPauseCam?.addEventListener('click', () => {
    AudioFX.ui();
    UIState.actions.cycleCamera?.();
  });

  E.btnPauseBgm?.addEventListener('click', () => {
    AudioFX.toggleBGM();
    AudioFX.ui();
    syncPauseButtons(UIState.ctx);
  });

  E.btnPauseMute?.addEventListener('click', () => {
    AudioFX.toggleMute();
    syncPauseButtons(UIState.ctx);
  });

  // Fail Screen Respawn
  E.btnRespawn?.addEventListener('click', () => {
    AudioFX.ui();
    hideFailScreen();
    UIState.actions.respawnAfterFail?.();
  });

  // Backdrop click-outside to close modals
  [E.shopModal, E.legendModal, E.pauseModal].forEach((backdrop) => {
    backdrop?.addEventListener('mousedown', (ev) => {
      if (ev.target !== backdrop) return;
      AudioFX.ui();
      backdrop.classList.add('hidden');
      if (backdrop === E.shopModal) UIState.actions.closeShop?.();
      if (backdrop === E.pauseModal && E.titleScreen?.classList.contains('hidden')) {
        UIState.actions.resumeGame?.();
      }
    });
  });

  // Weapon Wheel Pointer & Mouse Angle Tracking (supports BOTH PointerLock & normal cursor!)
  window.addEventListener('mousemove', (ev) => {
    if (!UIState.wheelOpen) return;
    let dx = 0;
    let dy = 0;
    if (document.pointerLockElement) {
      UIState.wheelCursorX += ev.movementX || 0;
      UIState.wheelCursorY += ev.movementY || 0;
      const dist = Math.hypot(UIState.wheelCursorX, UIState.wheelCursorY);
      if (dist > 150) {
        UIState.wheelCursorX = (UIState.wheelCursorX / dist) * 150;
        UIState.wheelCursorY = (UIState.wheelCursorY / dist) * 150;
      }
      dx = UIState.wheelCursorX;
      dy = UIState.wheelCursorY;
    } else {
      dx = ev.clientX - window.innerWidth * 0.5;
      dy = ev.clientY - window.innerHeight * 0.5;
    }

    if (dx * dx + dy * dy > 26 * 26) {
      // Top (-90deg) = slot 0, clockwise 72deg each
      let deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
      if (deg < 0) deg += 360;
      const idx = Math.floor(((deg + 36) % 360) / 72) % WEAPONS.length;
      if (idx !== UIState.wheelSelectedIdx) {
        selectWheelIndex(idx, true);
      }
    }
  });

  E.wheelSectors.forEach((sec, idx) => {
    sec?.addEventListener('mouseenter', () => {
      if (UIState.wheelOpen && idx !== UIState.wheelSelectedIdx) {
        selectWheelIndex(idx, true);
      }
    });
    sec?.addEventListener('mousedown', (ev) => {
      ev.stopPropagation();
      selectWheelIndex(idx, true);
      toggleWeaponWheel(false, UIState.ctx);
    });
  });

  return ctx?.ui;
}

// ============================================================================
// 5. RADIAL WEAPON WHEEL (toggleWeaponWheel)
// ============================================================================

function getWeaponAmmoState(P, idx) {
  const w = WEAPONS[idx] || WEAPONS[0];
  if (!P) return { mag: w.mag, res: w.maxRes };

  if (Array.isArray(P.ammo) && P.ammo[idx] !== undefined) {
    const entry = P.ammo[idx];
    if (typeof entry === 'object' && entry !== null) {
      return { mag: entry.mag ?? w.mag, res: entry.res ?? entry.reserve ?? w.maxRes };
    }
    if (typeof entry === 'number') {
      const resArr = P.reserveAmmo || P.ammoRes || [];
      return { mag: entry, res: resArr[idx] ?? w.maxRes };
    }
  }
  if (Array.isArray(P.magAmmo)) {
    return {
      mag: P.magAmmo[idx] ?? w.mag,
      res: P.resAmmo?.[idx] ?? w.maxRes
    };
  }
  if (Array.isArray(P.weapons) && P.weapons[idx]) {
    return {
      mag: P.weapons[idx].mag ?? w.mag,
      res: P.weapons[idx].res ?? P.weapons[idx].reserve ?? w.maxRes
    };
  }
  if (P.ammo && typeof P.ammo === 'object' && P.ammo[w.id]) {
    const entry = P.ammo[w.id];
    return { mag: entry.mag ?? w.mag, res: entry.res ?? entry.reserve ?? w.maxRes };
  }
  return { mag: w.mag, res: w.maxRes };
}

function getCurrentWeaponIdx(P) {
  if (!P) return 0;
  const raw = P.weaponIdx ?? P.currentWeapon ?? P.wepIdx ?? 0;
  return Math.max(0, Math.min(WEAPONS.length - 1, Number(raw) || 0));
}

function selectWheelIndex(idx, playSound = false) {
  const clamped = Math.max(0, Math.min(WEAPONS.length - 1, idx));
  UIState.wheelSelectedIdx = clamped;
  if (playSound) AudioFX.ui();

  const ctx = UIState.ctx;
  const P = ctx?.player;
  const w = WEAPONS[clamped];
  const ammo = getWeaponAmmoState(P, clamped);

  UIState.els.wheelSectors.forEach((sec, i) => {
    sec?.classList.toggle('selected', i === clamped);
  });

  if (UIState.els.wheelHubName) UIState.els.wheelHubName.textContent = w.name;
  if (UIState.els.wheelHubAmmo) UIState.els.wheelHubAmmo.textContent = `${ammo.mag} / ${ammo.res}`;

  const totalDmg = w.dmg * (w.pellets || 1);
  const dmgPct = Math.min(100, Math.round((totalDmg / 192) * 100));
  const rofPct = Math.min(100, Math.round((w.rpm / 860) * 100));
  const accPct = Math.max(18, Math.min(100, Math.round((1 - w.spread / 0.068) * 100)));

  if (UIState.els.wheelStatDmg) UIState.els.wheelStatDmg.style.width = `${dmgPct}%`;
  if (UIState.els.wheelStatRof) UIState.els.wheelStatRof.style.width = `${rofPct}%`;
  if (UIState.els.wheelStatAcc) UIState.els.wheelStatAcc.style.width = `${accPct}%`;

  // Apply selection immediately onto player / hooks if available
  if (P) {
    if ('weaponIdx' in P || (!('currentWeapon' in P) && !('wepIdx' in P))) {
      P.weaponIdx = clamped;
    }
    if ('currentWeapon' in P) P.currentWeapon = clamped;
    if ('wepIdx' in P) P.wepIdx = clamped;
  }
  ctx?.callbacks?.switchWeapon?.(clamped);
  window.dispatchEvent(
    new CustomEvent('lmv:weapon-select', { detail: { index: clamped, id: w.id } })
  );
}

export function toggleWeaponWheel(show, ctx = UIState.ctx) {
  if (!UIState.domCreated) createDOMStructure();
  if (ctx) UIState.ctx = ctx;

  const nextShow = typeof show === 'boolean' ? show : !UIState.wheelOpen;
  if (nextShow === UIState.wheelOpen) return UIState.wheelSelectedIdx;

  UIState.wheelOpen = nextShow;
  const el = UIState.els.weaponWheel;
  if (!el) return UIState.wheelSelectedIdx;

  if (nextShow) {
    const P = UIState.ctx?.player;
    UIState.wheelCursorX = 0;
    UIState.wheelCursorY = 0;

    // Refresh ammo counts on all 5 radial labels
    for (let i = 0; i < WEAPONS.length; i++) {
      const a = getWeaponAmmoState(P, i);
      if (UIState.els.wheelSlotAmmos[i]) {
        UIState.els.wheelSlotAmmos[i].textContent = `${a.mag}/${a.res}`;
      }
    }

    selectWheelIndex(getCurrentWeaponIdx(P), false);
    AudioFX.ui();
    el.classList.remove('hidden');
  } else {
    el.classList.add('hidden');
  }

  return UIState.wheelSelectedIdx;
}

// ============================================================================
// 6. IN-GAME HUD UPDATE (updateHUD)
// ============================================================================

const TIME_LABELS = {
  golden: 'GOLDEN // 夕暮れ',
  noon: 'NOON // 真昼',
  dusk: 'DUSK // 黄昏',
  night: 'NIGHT // 深夜'
};

const CAM_LABELS = ['CAM: 標準チェイス', 'CAM: 近接アクション', 'CAM: ボンネット視点'];

export function updateHUD(ctx, drivingTelemetry, promptText, dt, now) {
  if (!UIState.domCreated) createDOMStructure();
  if (!ctx) return;
  UIState.ctx = ctx;

  // Support both (ctx, drivingTelemetry, promptText, dt, now) AND (ctx, dt, now) signatures seamlessly
  let telemetry = drivingTelemetry;
  let prompt = promptText;
  let curNow = now;
  if (typeof drivingTelemetry === 'number') {
    telemetry = ctx.drivingTelemetry || null;
    prompt = ctx.promptText || '';
    curNow = typeof promptText === 'number' ? promptText : performance.now() * 0.001;
  } else if (typeof curNow !== 'number') {
    curNow = performance.now() * 0.001;
  }

  const E = UIState.els;
  const P = ctx.player || {};
  const save = ctx.saveData || {};

  // Ensure Title screen cash stays fresh if title is visible
  if (E.titleScreen && !E.titleScreen.classList.contains('hidden')) {
    const titleCash = getAvailableCash(ctx);
    if (titleCash !== UIState.lastCash) {
      UIState.lastCash = titleCash;
      syncTitleScreenStats(ctx);
    }
  }

  // 1) Vitals: HP, Armor, Stamina / Nitro
  const hpMax = P.maxHp || 100;
  const hpCur = Math.max(0, Math.min(hpMax, P.hp ?? 100));
  const hpPct = (hpCur / hpMax) * 100;
  if (E.barHp) {
    E.barHp.style.width = `${hpPct.toFixed(1)}%`;
    E.barHp.classList.toggle('low-hp', hpPct <= 32);
  }

  const armorMax = P.maxArmor || 100;
  const armorCur = Math.max(0, Math.min(armorMax, P.armor ?? 0));
  if (E.barArmor) {
    E.barArmor.style.width = `${((armorCur / armorMax) * 100).toFixed(1)}%`;
  }

  const car = P.inVehicle || P.car || P.vehicle || (telemetry && telemetry.inCar ? true : null);
  const inCar = !!car;

  if (E.barStamina) {
    if (inCar) {
      const carObj = typeof car === 'object' ? car : null;
      const nitroRaw = telemetry?.nitro ?? carObj?.nitro ?? 100;
      const nitroMax = telemetry?.maxNitro ?? carObj?.maxNitro ?? (nitroRaw <= 1.05 ? 1 : 100);
      const nitroPct = Math.max(0, Math.min(100, (nitroRaw / nitroMax) * 100));
      E.barStamina.style.width = `${nitroPct.toFixed(1)}%`;
      E.barStamina.classList.add('nitro-mode');
    } else {
      const stamMax = P.maxStamina || (P.stamina !== undefined && P.stamina <= 1.05 ? 1 : 100);
      const stamCur = P.stamina ?? stamMax;
      const stamPct = Math.max(0, Math.min(100, (stamCur / stamMax) * 100));
      E.barStamina.style.width = `${stamPct.toFixed(1)}%`;
      E.barStamina.classList.remove('nitro-mode');
    }
  }

  // 2) Wanted Stars & Police Radar Border State
  const wanted = Math.max(0, Math.min(5, Math.round(P.wanted ?? ctx.wanted ?? 0)));
  const spottedFlag =
    P.spotted ??
    P.policeSpotted ??
    ctx.policeSpotted ??
    (wanted > 0 ? !((P.evadeProg ?? P.evadeTimer ?? ctx.evadeTimer ?? 0) > 0.04) : false);
  const isEvading = wanted > 0 && (P.evading === true || !spottedFlag);

  if (E.wantedRow) {
    E.wantedRow.classList.toggle('calm', wanted === 0);
    const strobePhase = Math.floor(curNow * 6.5) % 2 === 0;
    for (let i = 0; i < 5; i++) {
      const st = E.stars[i];
      if (!st) continue;
      const active = i < wanted;
      st.classList.toggle('active', active);
      st.classList.toggle('evading', active && isEvading);
      st.classList.toggle('strobe-red', active && !isEvading && (i % 2 === 0 ? strobePhase : !strobePhase));
      st.classList.toggle('strobe-blue', active && !isEvading && (i % 2 === 0 ? !strobePhase : strobePhase));
    }
  }

  if (E.radarTiltBox) {
    E.radarTiltBox.classList.toggle('police-spotted', wanted > 0 && !isEvading);
    E.radarTiltBox.classList.toggle('police-evading', isEvading);
  }

  if (E.radarEvadeBanner) {
    E.radarEvadeBanner.classList.toggle('hidden', !isEvading);
    if (isEvading && E.radarEvadeSec) {
      let rem = P.evadeRemaining ?? ctx.evadeRemaining ?? P.wantedLoseTimer ?? null;
      if (rem === null && typeof P.evadeProg === 'number') {
        rem = Math.max(0.1, (1 - P.evadeProg) * (9 + wanted * 3));
      }
      E.radarEvadeSec.textContent = typeof rem === 'number' && rem > 0 ? `${rem.toFixed(1)}s` : 'LOS CLEAR';
    }
  }

  // 3) Cash & Unbanked Loot Stack
  const cashVal = getAvailableCash(ctx);
  if (cashVal !== UIState.lastCash && E.hudCash) {
    const grew = UIState.lastCash >= 0 && cashVal > UIState.lastCash;
    UIState.lastCash = cashVal;
    E.hudCash.textContent = formatMoney(cashVal);
    if (grew) {
      E.hudCash.classList.add('cash-bump');
      setTimeout(() => E.hudCash?.classList.remove('cash-bump'), 220);
    }
  }

  const lootVal = Math.max(0, Math.round(P.unbankedLoot ?? P.loot ?? 0));
  if (E.hudLoot) {
    E.hudLoot.classList.toggle('hidden', lootVal <= 0);
    if (lootVal !== UIState.lastLoot) {
      UIState.lastLoot = lootVal;
      E.hudLoot.textContent = `+${formatMoney(lootVal)} 未入金戦利品`;
    }
  }

  // Safehouse GPS distance tag on radar when holding loot
  if (E.radarGpsTag) {
    if (lootVal > 0 && ctx.safehouse) {
      const sh = getEntityXZ(ctx.safehouse);
      const pl = getPlayerXZ(ctx);
      if (sh) {
        const d = Math.round(Math.hypot(sh.x - pl.x, sh.z - pl.z));
        E.radarGpsTag.classList.remove('hidden');
        if (E.radarGpsDist) E.radarGpsDist.textContent = `${d}m`;
      }
    } else {
      E.radarGpsTag.classList.add('hidden');
    }
  }

  // 4) On-Foot Weapon Card vs Driving Telemetry Cluster
  if (E.weaponCard) E.weaponCard.classList.toggle('hidden', inCar);
  if (E.drivingCard) E.drivingCard.classList.toggle('hidden', !inCar);
  if (E.crosshair) E.crosshair.classList.toggle('driving-reticle', inCar);

  if (!inCar) {
    const wIdx = getCurrentWeaponIdx(P);
    const wep = WEAPONS[wIdx] || WEAPONS[0];
    const ammo = getWeaponAmmoState(P, wIdx);

    if (E.hudWeaponName) E.hudWeaponName.textContent = wep.name;
    if (E.hudMk2Badge) E.hudMk2Badge.classList.toggle('hidden', !(save.weaponMk2 || P.weaponMk2));
    if (E.hudAmmoMag) {
      E.hudAmmoMag.textContent = String(ammo.mag);
      E.hudAmmoMag.classList.toggle('ammo-low', ammo.mag <= Math.max(2, Math.floor(wep.mag * 0.25)));
    }
    if (E.hudAmmoRes) E.hudAmmoRes.textContent = `/ ${ammo.res}`;

    // Reload progress bar
    const isReloading = !!(P.reloading || (P.reloadTimer && P.reloadTimer > 0));
    if (E.reloadBarWrap) {
      E.reloadBarWrap.classList.toggle('hidden', !isReloading);
      if (isReloading && E.reloadBarFill) {
        let prog = P.reloadProgress;
        if (typeof prog !== 'number') {
          const total = wep.reload || 1.2;
          const rem = P.reloadTimer ?? 0;
          prog = Math.max(0, Math.min(1, 1 - rem / total));
        }
        E.reloadBarFill.style.width = `${(prog * 100).toFixed(1)}%`;
      }
    }

    for (let i = 0; i < E.wepPills.length; i++) {
      E.wepPills[i]?.classList.toggle('active', i === wIdx);
    }

    // Dynamic reticle spread
    if (E.crosshair) {
      const baseSpread = (P.ads || P.isAiming) ? wep.adsSpread : wep.spread;
      const liveSpread = P.currentSpread ?? (baseSpread + (P.recoilBloom || 0));
      const px = Math.max(4, Math.min(34, Math.round(5 + liveSpread * 380)));
      E.crosshair.style.setProperty('--spread-px', `${px}px`);
    }
  } else {
    // Driving cluster readout
    const carObj = typeof car === 'object' ? car : {};
    const spec = carObj.spec || CAR_SPECS[carObj.specId] || CAR_SPECS.turismo;
    const rawSpdMs = Math.hypot(carObj.vx || 0, carObj.vz || 0);
    const spdKmh = Math.round(
      telemetry?.spdKmh ?? telemetry?.speedKmh ?? (carObj.spdKmh ?? rawSpdMs * 3.6)
    );
    const rawRpm = telemetry?.rpm ?? carObj.rpm ?? 0.25;
    const rpmNorm = rawRpm > 2.5 ? Math.max(0, Math.min(1, (rawRpm - 800) / 7200)) : Math.max(0, Math.min(1, rawRpm));
    const displayRpm = Math.round(900 + rpmNorm * 7600);

    let gearLabel = telemetry?.gear ?? carObj.gear ?? 1;
    if (typeof gearLabel === 'number') {
      gearLabel = gearLabel < 0 ? 'R' : gearLabel === 0 ? 'N' : `G${Math.min(6, gearLabel)}`;
    } else if (/^[1-6]$/.test(String(gearLabel))) {
      gearLabel = `G${gearLabel}`;
    }

    if (E.hudCarName) E.hudCarName.textContent = telemetry?.carName || spec?.name || 'VEHICLE';
    if (E.hudSpeedKmh) E.hudSpeedKmh.textContent = String(Math.abs(spdKmh));
    if (E.hudGear) E.hudGear.textContent = String(gearLabel);
    if (E.hudRpmText) E.hudRpmText.textContent = `${displayRpm.toLocaleString('en-US')} RPM`;

    if (E.rpmArcFill) {
      const arcLen = 157;
      const offset = arcLen * (1 - rpmNorm);
      E.rpmArcFill.style.strokeDashoffset = offset.toFixed(1);
    }

    const carHpMax = telemetry?.maxHp ?? carObj.maxHp ?? spec?.hp ?? 150;
    const carHp = Math.max(0, Math.min(carHpMax, telemetry?.hp ?? carObj.hp ?? carHpMax));
    const carHpPct = (carHp / carHpMax) * 100;
    if (E.hudCarHpFill) {
      E.hudCarHpFill.style.width = `${carHpPct.toFixed(1)}%`;
      E.hudCarHpFill.style.background =
        carHpPct < 30 ? '#ef4444' : carHpPct < 60 ? '#f59e0b' : '#22c55e';
    }

    // 4-wheel per-tire puncture status indicator + driving physics cue
    let burstCount = 0;
    const tiresArr = carObj.tires || carObj.vis?.tires || telemetry?.tires || null;
    if (E.hudTires) {
      for (let ti = 0; ti < 4; ti++) {
        const pip = E.hudTires[ti];
        if (!pip) continue;
        const tState = Array.isArray(tiresArr) ? tiresArr[ti] : null;
        const isBurst = !!(tState && (tState.burst || tState.punctured || tState.flat));
        if (isBurst) burstCount++;
        pip.classList.toggle('burst', isBurst);
      }
    }

    // Driving physics cue (Brake / Tire Burst / Drift / Nitro)
    if (E.hudDriveCue) {
      const brakeCue = !!(telemetry?.showBrakeCue || telemetry?.brakeCue || carObj.brakeCue);
      const nitroOn = !!(telemetry?.nitroActive || carObj.nitroActive);
      const drifting = !!(telemetry?.drifting || carObj.drifting || (telemetry?.squealAmt ?? carObj.squealAmt ?? 0) > 0.45);
      E.hudDriveCue.className = '';
      if (brakeCue) {
        E.hudDriveCue.textContent = 'BRAKE // 減速旋回';
        E.hudDriveCue.classList.add('cue-brake');
      } else if (nitroOn) {
        E.hudDriveCue.textContent = 'NITRO BOOST';
        E.hudDriveCue.classList.add('cue-nitro');
      } else if (burstCount > 0) {
        E.hudDriveCue.textContent = `TIRE BURST ×${burstCount}`;
        E.hudDriveCue.classList.add('cue-brake');
      } else if (drifting) {
        E.hudDriveCue.textContent = 'DRIFT';
        E.hudDriveCue.classList.add('cue-drift');
      } else {
        E.hudDriveCue.classList.add('hidden');
      }
    }
  }

  // 5) Bottom-Right District Crossing Callout + Time & Camera Status
  const plPos = getPlayerXZ(ctx);
  const distObj = getDistrictAt(plPos.x, plPos.z);
  if (distObj && distObj.en !== UIState.lastDistrictEn) {
    const hadPrev = UIState.lastDistrictEn !== '';
    UIState.lastDistrictEn = distObj.en;
    const parts = distObj.name.split('//');
    if (E.hudDistrictEn) E.hudDistrictEn.textContent = distObj.en;
    if (E.hudDistrictJp) E.hudDistrictJp.textContent = (parts[1] || distObj.name).trim();
    if (hadPrev && E.districtCallout) {
      E.districtCallout.classList.remove('callout-flash');
      void E.districtCallout.offsetWidth;
      E.districtCallout.classList.add('callout-flash');
    }
  }

  if (E.hudTimeLabel) {
    E.hudTimeLabel.textContent = TIME_LABELS[ctx.timePreset] || TIME_LABELS.golden;
  }
  if (E.hudCamLabel) {
    E.hudCamLabel.textContent = CAM_LABELS[ctx.camMode || 0] || CAM_LABELS[0];
  }
  if (E.hudAudioPill) {
    E.hudAudioPill.textContent = `SFX: ${AudioFX.muted ? 'MUTE' : 'ON'} | BGM: ${AudioFX.bgmEnabled ? 'ON' : 'OFF'}`;
  }

  // 6) Heist Progress Card (Thermal drill, register intimidation, safe cracking)
  const heistInfo = ctx.heistUI || ctx.activeHeist || telemetry?.heist || null;
  const heistProgVal = heistInfo ? (heistInfo.progress ?? heistInfo.prog) : null;
  if (E.heistProgressCard) {
    if (heistInfo && typeof heistProgVal === 'number' && heistProgVal > 0 && heistProgVal < 1) {
      E.heistProgressCard.classList.remove('hidden');
      const pct = Math.round(heistProgVal * 100);
      if (E.heistProgLabel) E.heistProgLabel.textContent = heistInfo.label || '強盗進行中...';
      if (E.heistProgPct) E.heistProgPct.textContent = `${pct}%`;
      if (E.heistProgFill) E.heistProgFill.style.width = `${pct}%`;
    } else {
      E.heistProgressCard.classList.add('hidden');
    }
  }

  // 7) Context Interaction Prompt
  const effectivePrompt = prompt || ctx.interactPrompt || '';
  if (E.interactPrompt) {
    if (effectivePrompt) {
      E.interactPrompt.classList.remove('hidden');
      const formatted = formatPromptHTML(effectivePrompt);
      if (E.interactPrompt.innerHTML !== formatted) {
        E.interactPrompt.innerHTML = formatted;
      }
    } else {
      E.interactPrompt.classList.add('hidden');
    }
  }
}

// ============================================================================
// 7. 3D-TILTED LOS RADAR MINIMAP (drawMinimap)
// ============================================================================

const MAP_WORLD_MIN = -480;
const MAP_WORLD_SPAN = 960;
const MAP_BAKE_SIZE = 1024;
const MAP_PX_PER_M = MAP_BAKE_SIZE / MAP_WORLD_SPAN;

function worldToBakeX(wx) {
  return (wx - MAP_WORLD_MIN) * MAP_PX_PER_M;
}
function worldToBakeZ(wz) {
  return (wz - MAP_WORLD_MIN) * MAP_PX_PER_M;
}

function getEntityXZ(ent) {
  if (!ent) return null;
  if (typeof ent.x === 'number' && typeof ent.z === 'number') return { x: ent.x, z: ent.z };
  if (typeof ent.doorX === 'number' && typeof ent.doorZ === 'number') return { x: ent.doorX, z: ent.doorZ };
  if (ent.pos && typeof ent.pos.x === 'number') return { x: ent.pos.x, z: ent.pos.z };
  if (ent.mesh && ent.mesh.position) return { x: ent.mesh.position.x, z: ent.mesh.position.z };
  return null;
}

function getPlayerXZ(ctx) {
  const P = ctx?.player;
  const car = P?.inCar || P?.inVehicle || P?.car || P?.vehicle;
  if (car && typeof car === 'object') {
    const cp = getEntityXZ(car);
    if (cp) return cp;
  }
  const pp = getEntityXZ(P);
  return pp || { x: 0, z: 0 };
}

function bakeCityMapIfNeeded(ctx) {
  const walls = ctx?.walls || [];
  if (UIState.bakedCityCanvas && UIState.bakedWallCount === walls.length) {
    return UIState.bakedCityCanvas;
  }

  if (!UIState.bakedCityCanvas) {
    UIState.bakedCityCanvas = document.createElement('canvas');
    UIState.bakedCityCanvas.width = MAP_BAKE_SIZE;
    UIState.bakedCityCanvas.height = MAP_BAKE_SIZE;
  }

  const c = UIState.bakedCityCanvas;
  const g = c.getContext('2d');
  const S = MAP_PX_PER_M;

  // 1) Base terrain (Vinewood hills & outer dark slate)
  g.fillStyle = '#0c1320';
  g.fillRect(0, 0, MAP_BAKE_SIZE, MAP_BAKE_SIZE);

  // 2) Pacific Ocean Coastline Water (x < -370) & Vespucci Sandy Beach
  const coastX = worldToBakeX(-370);
  const oceanGrad = g.createLinearGradient(0, 0, coastX, 0);
  oceanGrad.addColorStop(0, '#06243a');
  oceanGrad.addColorStop(0.75, '#0b3b5b');
  oceanGrad.addColorStop(1, '#12537a');
  g.fillStyle = oceanGrad;
  g.fillRect(0, 0, coastX, MAP_BAKE_SIZE);

  // Sandy beachfront strip (-370 .. -352)
  g.fillStyle = '#332b20';
  g.fillRect(coastX, worldToBakeZ(-395), 18 * S, 790 * S);

  // White surf foam line along x = -370
  g.strokeStyle = 'rgba(125, 211, 252, 0.55)';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(coastX, 0);
  g.lineTo(coastX, MAP_BAKE_SIZE);
  g.stroke();

  // 3) Urban Blocks & 8.8m Drivable Back-Alleys
  for (let bx = 0; bx < 6; bx++) {
    for (let bz = 0; bz < 6; bz++) {
      const cx = -300 + bx * 120;
      const cz = -300 + bz * 120;

      // Sidewalk block pad (96m x 96m)
      g.fillStyle = bx === 1 && bz === 2 ? '#132820' : '#161f2e';
      g.fillRect(worldToBakeX(cx - 48), worldToBakeZ(cz - 48), 96 * S, 96 * S);

      // 8.8m Drivable Back-Alleys cutting across each city block
      g.fillStyle = '#212d42';
      // East-West 8.8m alley (plus store service lane)
      g.fillRect(worldToBakeX(cx - 48), worldToBakeZ(cz - ALLEY_W * 0.5), 96 * S, ALLEY_W * S);
      g.fillRect(worldToBakeX(cx - 48), worldToBakeZ(cz - 3.5), 96 * S, 11 * S);
      // North-South 8.8m alley
      g.fillRect(worldToBakeX(cx - ALLEY_W * 0.5), worldToBakeZ(cz - 48), ALLEY_W * S, 96 * S);

      // Subtle alley dashed guide
      g.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      g.lineWidth = 1;
      g.setLineDash([3, 4]);
      g.beginPath();
      g.moveTo(worldToBakeX(cx - 46), worldToBakeZ(cz));
      g.lineTo(worldToBakeX(cx + 46), worldToBakeZ(cz));
      g.moveTo(worldToBakeX(cx), worldToBakeZ(cz - 46));
      g.lineTo(worldToBakeX(cx), worldToBakeZ(cz + 46));
      g.stroke();
      g.setLineDash([]);
    }
  }

  // 4) Main 24m Multi-Lane Avenues (ROAD_COORDS)
  g.fillStyle = '#29374f';
  for (const r of ROAD_COORDS) {
    // North-South Avenue
    g.fillRect(
      worldToBakeX(r - ROAD_W * 0.5),
      worldToBakeZ(-CITY_HALF - ROAD_W * 0.5),
      ROAD_W * S,
      (CITY_HALF * 2 + ROAD_W) * S
    );
    // East-West Avenue
    g.fillRect(
      worldToBakeX(-CITY_HALF - ROAD_W * 0.5),
      worldToBakeZ(r - ROAD_W * 0.5),
      (CITY_HALF * 2 + ROAD_W) * S,
      ROAD_W * S
    );
  }

  // Avenue double-yellow centerlines
  g.strokeStyle = 'rgba(250, 204, 21, 0.30)';
  g.lineWidth = 1.1;
  g.setLineDash([6, 5]);
  for (const r of ROAD_COORDS) {
    g.beginPath();
    g.moveTo(worldToBakeX(r), worldToBakeZ(-CITY_HALF));
    g.lineTo(worldToBakeX(r), worldToBakeZ(CITY_HALF));
    g.moveTo(worldToBakeX(-CITY_HALF), worldToBakeZ(r));
    g.lineTo(worldToBakeX(CITY_HALF), worldToBakeZ(r));
    g.stroke();
  }
  g.setLineDash([]);

  // 5) Exact Building Footprints from ctx.walls (leaves exact real 8.8m alleys open!)
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    if (w.active === false || w.indoor || w.h < 2.2) continue;
    const x = worldToBakeX(w.minX);
    const z = worldToBakeZ(w.minZ);
    const bw = (w.maxX - w.minX) * S;
    const bd = (w.maxZ - w.minZ) * S;
    if (bw < 1.2 || bd < 1.2) continue;

    g.fillStyle = w.col || '#0e1421';
    g.fillRect(x, z, bw, bd);
    g.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    g.lineWidth = 1;
    g.strokeRect(x, z, bw, bd);
  }

  UIState.bakedWallCount = walls.length;
  return c;
}

function nearestRoadCoord(v) {
  let best = ROAD_COORDS[0];
  let bestD = Math.abs(v - best);
  for (let i = 1; i < ROAD_COORDS.length; i++) {
    const d = Math.abs(v - ROAD_COORDS[i]);
    if (d < bestD) {
      bestD = d;
      best = ROAD_COORDS[i];
    }
  }
  return best;
}

function drawBlipSquare(g, x, z, size, fill, stroke = '#05080f') {
  g.fillStyle = fill;
  g.strokeStyle = stroke;
  g.lineWidth = 1.6;
  g.fillRect(x - size, z - size, size * 2, size * 2);
  g.strokeRect(x - size, z - size, size * 2, size * 2);
}

function drawBlipDiamond(g, x, z, size, fill, stroke = '#ffffff') {
  g.beginPath();
  g.moveTo(x, z - size);
  g.lineTo(x + size, z);
  g.lineTo(x, z + size);
  g.lineTo(x - size, z);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  g.strokeStyle = stroke;
  g.lineWidth = 1.4;
  g.stroke();
}

export function drawMinimap(ctx, now = performance.now() * 0.001) {
  if (!UIState.domCreated) createDOMStructure();
  const g = UIState.mapCtx;
  const canvas = UIState.mapCanvas;
  if (!g || !canvas || !ctx) return;

  const W = canvas.width;   // 472 (2x supersampled)
  const H = canvas.height;  // 332
  const cx = W * 0.5;
  const cy = H * 0.56;      // Slightly lower center so more road ahead is visible

  const P = ctx.player || {};
  const pl = getPlayerXZ(ctx);

  // Dynamic GTA5 speed zoom
  const car = P.inCar || P.inVehicle || P.car || P.vehicle;
  const spdMs = car && typeof car === 'object' ? Math.hypot(car.vx || 0, car.vz || 0) : 0;
  const targetScale = car ? Math.max(1.35, 2.25 - spdMs * 0.014) : 2.55;
  UIState.radarScaleSmoothed += (targetScale - UIState.radarScaleSmoothed) * 0.12;
  const worldToScreenScale = UIState.radarScaleSmoothed; // canvas px per world meter

  // Heading-up rotation from camera forward direction
  let fx = 0;
  let fz = -1;
  if (ctx.camera && ctx.camera.getWorldDirection) {
    ctx.camera.getWorldDirection(_camFwd);
    const len = Math.hypot(_camFwd.x, _camFwd.z);
    if (len > 1e-4) {
      fx = _camFwd.x / len;
      fz = _camFwd.z / len;
    }
  }
  // alpha rotates world (+X east, +Z south) so camera forward points straight up (-Y)
  const alpha = Math.atan2(fx, -fz);

  g.save();
  g.fillStyle = '#08101c';
  g.fillRect(0, 0, W, H);

  // Transform into world-meter space centered on player & rotated by heading
  g.save();
  g.translate(cx, cy);
  g.rotate(-alpha);
  g.scale(worldToScreenScale, worldToScreenScale);
  g.translate(-pl.x, -pl.z);

  // 1) Blit pre-baked high-res coastline + avenues + 8.8m alleys + buildings
  const baked = bakeCityMapIfNeeded(ctx);
  g.drawImage(
    baked,
    MAP_WORLD_MIN,
    MAP_WORLD_MIN,
    MAP_WORLD_SPAN,
    MAP_WORLD_SPAN
  );

  // 2) GPS Route Line to Safehouse when holding unbanked loot (P.unbankedLoot > 0)
  const lootVal = P.unbankedLoot ?? P.loot ?? 0;
  const shPos = getEntityXZ(ctx.safehouse);
  if (lootVal > 0 && shPos) {
    const rX = nearestRoadCoord(pl.x);
    const rZ = nearestRoadCoord(shPos.z);

    g.save();
    g.strokeStyle = 'rgba(251, 191, 36, 0.92)';
    g.lineWidth = 3.2 / worldToScreenScale;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(pl.x, pl.z);
    if (Math.hypot(shPos.x - pl.x, shPos.z - pl.z) > 48) {
      g.lineTo(rX, pl.z);
      g.lineTo(rX, rZ);
      g.lineTo(shPos.x, rZ);
    }
    g.lineTo(shPos.x, shPos.z);
    g.stroke();
    g.restore();
  }

  // 3) Real-Time Red/Blue Translucent Police Vision Cones (cruisers + foot officers)
  const wanted = P.wanted ?? ctx.wanted ?? 0;
  const policeCars = ctx.policeCars || [];
  const invS = 1 / worldToScreenScale;

  for (let i = 0; i < policeCars.length; i++) {
    const cop = policeCars[i];
    if (!cop || cop.dead || (cop.hp !== undefined && cop.hp <= 0)) continue;
    const cp = getEntityXZ(cop);
    if (!cp) continue;
    if (Math.abs(cp.x - pl.x) > 190 || Math.abs(cp.z - pl.z) > 190) continue;

    // Auto-calibrate yaw forward direction if moving fast
    let dirX = 0;
    let dirZ = 1;
    if (typeof cop.dirX === 'number' && typeof cop.dirZ === 'number') {
      dirX = cop.dirX;
      dirZ = cop.dirZ;
    } else {
      const yaw = cop.yaw ?? cop.mesh?.rotation?.y ?? 0;
      const sx = Math.sin(yaw);
      const cz = Math.cos(yaw);
      if (typeof cop.vx === 'number' && typeof cop.vz === 'number') {
        const sp2 = cop.vx * cop.vx + cop.vz * cop.vz;
        if (sp2 > 16) {
          const dot = cop.vx * sx + cop.vz * cz;
          if (Math.abs(dot) > 1.5) UIState.copYawSign = dot >= 0 ? 1 : -1;
        }
      }
      dirX = sx * UIState.copYawSign;
      dirZ = cz * UIState.copYawSign;
    }

    const heading = Math.atan2(dirZ, dirX);
    const coneRange = wanted > 0 ? 86 : 52;
    const halfFov = 0.64; // ~37 deg half-angle
    const isRedPhase = Math.floor(now * 6 + i) % 2 === 0;

    const grad = g.createRadialGradient(cp.x, cp.z, 2, cp.x, cp.z, coneRange);
    if (isRedPhase) {
      grad.addColorStop(0, 'rgba(239, 68, 68, 0.42)');
      grad.addColorStop(1, 'rgba(239, 68, 68, 0.02)');
    } else {
      grad.addColorStop(0, 'rgba(59, 130, 246, 0.42)');
      grad.addColorStop(1, 'rgba(59, 130, 246, 0.02)');
    }

    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(cp.x, cp.z);
    g.arc(cp.x, cp.z, coneRange, heading - halfFov, heading + halfFov);
    g.closePath();
    g.fill();
  }

  // Helicopter Searchlight Circle
  const heli = ctx.heli;
  const heliActive =
    heli && (heli.active || (heli.mesh && heli.mesh.visible)) && wanted > 0;
  if (heliActive) {
    const hp =
      (typeof heli.spotX === 'number' ? { x: heli.spotX, z: heli.spotZ } : null) ||
      getEntityXZ(heli);
    if (hp) {
      const pulseR = 26 + Math.sin(now * 5) * 2.5;
      g.fillStyle = 'rgba(103, 232, 249, 0.18)';
      g.strokeStyle = 'rgba(103, 232, 249, 0.78)';
      g.lineWidth = 1.8 * invS;
      g.beginPath();
      g.arc(hp.x, hp.z, pulseR, 0, Math.PI * 2);
      g.fill();
      g.stroke();

      // Spinning rotor cross
      g.save();
      g.translate(hp.x, hp.z);
      g.rotate(now * 9);
      g.strokeStyle = '#ffffff';
      g.lineWidth = 1.6 * invS;
      const rArm = 6 * invS;
      g.beginPath();
      g.moveTo(-rArm, 0); g.lineTo(rArm, 0);
      g.moveTo(0, -rArm); g.lineTo(0, rArm);
      g.stroke();
      g.restore();
    }
  }

  // 4) Color-Coded Store / Bank / Gun / Garage / Safehouse Icons
  const iconR = 4.6 * invS;

  // Counter Robbery Stores (Orange)
  const robStores = ctx.robStores || [];
  for (let i = 0; i < robStores.length; i++) {
    const s = robStores[i];
    const p = getEntityXZ(s);
    if (!p) continue;
    const cooling = (s.cooldown ?? 0) > 0 || s.robbed;
    drawBlipSquare(g, p.x, p.z, iconR * 0.9, cooling ? '#64748b' : '#fb923c');
  }

  // Smashable Case Stores: Jewelry / Pawn / VIP (Magenta Diamond)
  const caseStores = ctx.caseStores || [];
  for (let i = 0; i < caseStores.length; i++) {
    const s = caseStores[i];
    const p = getEntityXZ(s);
    if (!p) continue;
    drawBlipDiamond(g, p.x, p.z, iconR * 1.15, '#e879f9', '#090d16');
  }

  // Gun Shops (Crimson)
  const gunShops = ctx.gunShops || [];
  for (let i = 0; i < gunShops.length; i++) {
    const p = getEntityXZ(gunShops[i]);
    if (p) drawBlipSquare(g, p.x, p.z, iconR, '#f87171');
  }

  // LS Customs Repair Garages (Sky Blue)
  const repairShops = ctx.repairShops || [];
  for (let i = 0; i < repairShops.length; i++) {
    const p = getEntityXZ(repairShops[i]);
    if (p) drawBlipSquare(g, p.x, p.z, iconR, '#38bdf8');
  }

  // Pacific Standard Central Bank (Gold Diamond)
  const bankPos = getEntityXZ(ctx.bank);
  if (bankPos) {
    drawBlipDiamond(g, bankPos.x, bankPos.z, iconR * 1.45, '#fbbf24', '#ffffff');
  }

  // Safehouse (Emerald Beacon)
  if (shPos) {
    if (lootVal > 0) {
      const ringR = (8 + (now * 14) % 12) * invS;
      g.strokeStyle = 'rgba(52, 211, 153, 0.75)';
      g.lineWidth = 1.8 * invS;
      g.beginPath();
      g.arc(shPos.x, shPos.z, ringR, 0, Math.PI * 2);
      g.stroke();
    }
    drawBlipSquare(g, shPos.x, shPos.z, iconR * 1.25, '#34d399', '#ffffff');
  }

  // Cash Drops ($ green dots)
  const drops = ctx.cashDrops || [];
  for (let i = 0; i < drops.length; i++) {
    const dp = getEntityXZ(drops[i]);
    if (!dp) continue;
    g.fillStyle = '#4ade80';
    g.beginPath();
    g.arc(dp.x, dp.z, 3.2 * invS, 0, Math.PI * 2);
    g.fill();
  }

  // Armored Cash Van Icon (Cyan Shield Diamond)
  const vehicles = ctx.vehicles || [];
  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    if (!v || v.dead || (v.hp !== undefined && v.hp <= 0)) continue;
    const isVan =
      v.isArmoredVan || v.specId === 'armored' || v.spec?.id === 'armored' || v.spec?.kind === 'van';
    if (!isVan) continue;
    const vp = getEntityXZ(v);
    if (vp) {
      drawBlipDiamond(g, vp.x, vp.z, iconR * 1.35, '#22d3ee', '#fbbf24');
    }
  }

  // Police Cruiser Blips (Alternating Red/Blue)
  for (let i = 0; i < policeCars.length; i++) {
    const cop = policeCars[i];
    if (!cop || cop.dead || (cop.hp !== undefined && cop.hp <= 0)) continue;
    const cp = getEntityXZ(cop);
    if (!cp) continue;
    const col = Math.floor(now * 8 + i) % 2 === 0 ? '#ef4444' : '#3b82f6';
    drawBlipDiamond(g, cp.x, cp.z, iconR * 1.1, col, '#ffffff');
  }

  // Foot Enemies & Armed Guards (Red Dots + subtle short vision cone when wanted)
  const enemies = ctx.enemiesFoot || [];
  for (let i = 0; i < enemies.length; i++) {
    const en = enemies[i];
    if (!en || en.dead || (en.hp !== undefined && en.hp <= 0)) continue;
    const ep = getEntityXZ(en);
    if (!ep) continue;

    if (wanted > 0 && typeof en.yaw === 'number') {
      const eh = Math.atan2(Math.cos(en.yaw) * UIState.copYawSign, Math.sin(en.yaw) * UIState.copYawSign);
      g.fillStyle = 'rgba(239, 68, 68, 0.16)';
      g.beginPath();
      g.moveTo(ep.x, ep.z);
      g.arc(ep.x, ep.z, 26, eh - 0.5, eh + 0.5);
      g.closePath();
      g.fill();
    }

    g.fillStyle = '#ef4444';
    g.strokeStyle = '#ffffff';
    g.lineWidth = 1.2 * invS;
    g.beginPath();
    g.arc(ep.x, ep.z, 3.6 * invS, 0, Math.PI * 2);
    g.fill();
    g.stroke();
  }

  g.restore(); // Exit rotated world space

  // 5) Crisp GTA5 Player Chevron Arrow at Radar Center
  g.save();
  g.translate(cx, cy);
  // Rotate player arrow relative to camera if player/car faces elsewhere
  const ent = (car && typeof car === 'object') ? car : P;
  if (ent && typeof ent.yaw === 'number') {
    const pdx = Math.sin(ent.yaw) * UIState.copYawSign;
    const pdz = Math.cos(ent.yaw) * UIState.copYawSign;
    const relAng = Math.atan2(pdz, pdx) + Math.PI * 0.5 - alpha;
    // Only apply relative rotation if velocity confirms alignment, otherwise point up cleanly
    if (car && spdMs > 1.5 && typeof car.vx === 'number') {
      const vAng = Math.atan2(car.vz, car.vx) + Math.PI * 0.5 - alpha;
      g.rotate(vAng);
    } else if (!car) {
      g.rotate(relAng);
    }
  }

  g.fillStyle = '#ffffff';
  g.strokeStyle = '#04070d';
  g.lineWidth = 2.6;
  g.beginPath();
  g.moveTo(0, -11);
  g.lineTo(8.5, 9);
  g.lineTo(0, 4.5);
  g.lineTo(-8.5, 9);
  g.closePath();
  g.stroke();
  g.fill();
  g.restore();

  // 6) Orbiting North ('N') Compass Badge on Radar Rim
  const nAng = -Math.PI * 0.5 - alpha;
  const nx = Math.max(18, Math.min(W - 18, cx + Math.cos(nAng) * (W * 0.44)));
  const ny = Math.max(18, Math.min(H - 18, cy + Math.sin(nAng) * (H * 0.42)));
  g.fillStyle = 'rgba(6, 10, 18, 0.92)';
  g.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(nx, ny, 11, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  g.fillStyle = '#f8fafc';
  g.font = '800 13px Rajdhani, Bahnschrift, Segoe UI, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('N', nx, ny + 0.5);

  // Subtle scanline frame vignette
  const vig = g.createRadialGradient(cx, cy, H * 0.35, cx, cy, W * 0.62);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(3,6,12,0.42)');
  g.fillStyle = vig;
  g.fillRect(0, 0, W, H);

  g.restore();
}

// ============================================================================
// 8. TOASTS, BANNERS, 3D DAMAGE POPUPS & HITMARKER
// ============================================================================

export function addToast(text, cls = '') {
  if (!UIState.domCreated) createDOMStructure();
  const stack = UIState.els.toastStack;
  if (!stack || !text) return;

  // Cap max visible toasts so screen never clutters
  while (stack.children.length >= 5) {
    stack.firstElementChild.remove();
  }

  const item = document.createElement('div');
  item.className = `toast-item ${cls || ''}`.trim();
  item.textContent = text;
  stack.appendChild(item);

  setTimeout(() => {
    item.classList.add('fade-away');
    setTimeout(() => item.remove(), 260);
  }, 3100);
}

export function showBanner(title, sub = '', ms = 2400) {
  if (!UIState.domCreated) createDOMStructure();
  const E = UIState.els;
  if (!E.centerBanner) return;

  if (E.bannerTitle) E.bannerTitle.textContent = title || '';
  if (E.bannerSub) E.bannerSub.textContent = sub || '';
  E.centerBanner.classList.add('show');

  if (UIState.bannerTimer) clearTimeout(UIState.bannerTimer);
  UIState.bannerTimer = setTimeout(() => {
    E.centerBanner?.classList.remove('show');
  }, Math.max(600, ms));
}

export function popDmg(worldPos, camera, text, cls = '') {
  if (!UIState.domCreated) createDOMStructure();
  const cam = camera || UIState.ctx?.camera;
  if (!worldPos || !cam || UIState.dmgPool.length === 0) return;

  _projVec.set(worldPos.x || 0, worldPos.y ?? 1.5, worldPos.z || 0);
  _projVec.project(cam);
  if (_projVec.z > 1.0 || _projVec.z < -1.0) return;

  const sx = (_projVec.x * 0.5 + 0.5) * window.innerWidth + (Math.random() - 0.5) * 18;
  const sy = (-_projVec.y * 0.5 + 0.5) * window.innerHeight - 10;
  if (sx < -40 || sx > window.innerWidth + 40 || sy < -40 || sy > window.innerHeight + 40) return;

  const el = UIState.dmgPool[UIState.dmgPoolIdx];
  UIState.dmgPoolIdx = (UIState.dmgPoolIdx + 1) % UIState.dmgPool.length;

  el.className = `dmg-pop ${cls || ''}`.trim();
  el.textContent = String(text ?? '');
  el.classList.remove('hidden');

  if (el.animate) {
    const anim = el.animate(
      [
        { transform: `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) scale(0.85)`, opacity: 1 },
        { transform: `translate3d(${sx.toFixed(1)}px, ${(sy - 26).toFixed(1)}px, 0) scale(1.06)`, opacity: 1, offset: 0.25 },
        { transform: `translate3d(${sx.toFixed(1)}px, ${(sy - 56).toFixed(1)}px, 0) scale(0.96)`, opacity: 0 }
      ],
      { duration: 760, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' }
    );
    anim.onfinish = () => {
      el.classList.add('hidden');
    };
  } else {
    el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;
    setTimeout(() => el.classList.add('hidden'), 700);
  }
}

export function triggerHitmarker(isCrit = false) {
  if (!UIState.domCreated) createDOMStructure();
  const hm = UIState.els.hitmarker;
  if (!hm) return;

  hm.classList.toggle('crit', !!isCrit);
  hm.classList.add('active');

  if (UIState.hitmarkerTimer) clearTimeout(UIState.hitmarkerTimer);
  UIState.hitmarkerTimer = setTimeout(() => {
    hm.classList.remove('active', 'crit');
  }, isCrit ? 150 : 95);
}
