import { getConfig } from './storage.js';

let audioCtx = null;

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctx();
    } catch (_) {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function triggerHaptic(pattern) {
  try {
    const cfg = getConfig();
    if (!cfg.hapticsEnabled) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch (_) {}
}

function playTone({ freq, endFreq = null, duration = 0.055, gain = 0.036, type = 'sine', delay = 0 }) {
  try {
    const cfg = getConfig();
    if (!cfg.soundEnabled) return;
    const ctx = getAudioContext();
    if (!ctx) return;

    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), start + duration);
    }

    // Ataque suave de 5ms para carácter "cristal mate + madera seca"
    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.exponentialRampToValueAtTime(gain, start + 0.005);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    osc.connect(amp);
    amp.connect(ctx.destination);

    osc.start(start);
    osc.stop(start + duration + 0.01);
  } catch (_) {}
}

export function unlockAudio() {
  getAudioContext();
}

export function playTap() {
  playTone({ freq: 460, endFreq: 340, duration: 0.024, gain: 0.025, type: 'sine' });
  triggerHaptic(5);
}

export function playToggle(isPositive = true) {
  if (isPositive) {
    playTone({ freq: 500, endFreq: 720, duration: 0.055, gain: 0.04, type: 'sine' });
    triggerHaptic(10);
  } else {
    playTone({ freq: 320, endFreq: 230, duration: 0.06, gain: 0.032, type: 'triangle' });
    triggerHaptic(8);
  }
}

export function playSuccess() {
  playTone({ freq: 523.25, duration: 0.075, gain: 0.038, type: 'sine', delay: 0 });
  playTone({ freq: 659.25, duration: 0.12, gain: 0.04, type: 'sine', delay: 0.055 });
  triggerHaptic([10, 22, 12]);
}

export function playCash() {
  playTone({ freq: 659.25, duration: 0.06, gain: 0.036, type: 'sine', delay: 0 });
  playTone({ freq: 987.77, duration: 0.13, gain: 0.038, type: 'sine', delay: 0.055 });
  triggerHaptic([10, 18, 16]);
}

export function playError() {
  playTone({ freq: 210, endFreq: 165, duration: 0.11, gain: 0.038, type: 'triangle' });
  triggerHaptic([18, 28, 18]);
}
