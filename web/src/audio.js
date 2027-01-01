// Tổng hợp tiếng quân cờ gỗ chạm mặt bàn bằng Web Audio API (không tải file âm thanh).
// Khóa localStorage bắt đầu bằng "games" theo site.json để tránh đụng trang cùng origin.

const STORAGE_KEY = "games:ky-dai:muted";

export class WoodAudio {
  constructor() {
    this.ctx = null;
    this.unlocked = false;
    this.muted = this.loadMuted();
    this.noiseBuffer = null;
  }

  loadMuted() {
    try {
      return window.localStorage.getItem(STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  }

  saveMuted() {
    try {
      window.localStorage.setItem(STORAGE_KEY, this.muted ? "1" : "0");
    } catch {
      // Bỏ qua khi trình duyệt chặn bộ nhớ cục bộ
    }
  }

  unlock() {
    this.unlocked = true;
    if (this.muted) return;
    this.ensureContext();
  }

  setMuted(next) {
    this.muted = Boolean(next);
    this.saveMuted();
  }

  toggleMuted() {
    this.unlocked = true;
    this.setMuted(!this.muted);
    if (!this.muted) {
      this.ensureContext();
    }
    return this.muted;
  }

  ensureContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    if (!this.noiseBuffer && this.ctx) {
      const length = Math.floor(this.ctx.sampleRate * 0.045);
      const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.22));
      }
      this.noiseBuffer = buffer;
    }
    return this.ctx;
  }

  // Tiếng đặt quân: kết hợp cú chạm ngắn (noise lọc dải) và hai tần số cộng hưởng thân gỗ.
  playPieceDrop(side = "X") {
    if (!this.unlocked || this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== "running") return;

    const now = ctx.currentTime;
    const pitchShift = side === "X" ? 1.0 : 0.91;

    // 1. Cú gõ bề mặt gỗ khô gọn
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(1180 * pitchShift, now);
    bp.Q.setValueAtTime(2.6, now);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.45, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.032);

    noise.connect(bp);
    bp.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + 0.04);

    // 2. Cộng hưởng trầm của mặt bàn gỗ
    const low = ctx.createOscillator();
    low.type = "triangle";
    low.frequency.setValueAtTime(255 * pitchShift, now);
    low.frequency.exponentialRampToValueAtTime(135 * pitchShift, now + 0.065);

    const lowGain = ctx.createGain();
    lowGain.gain.setValueAtTime(0.28, now);
    lowGain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);

    low.connect(lowGain);
    lowGain.connect(ctx.destination);
    low.start(now);
    low.stop(now + 0.075);

    // 3. Tiếng đanh nhẹ của đĩa gỗ dày
    const high = ctx.createOscillator();
    high.type = "sine";
    high.frequency.setValueAtTime(760 * pitchShift, now);
    high.frequency.exponentialRampToValueAtTime(520 * pitchShift, now + 0.038);

    const highGain = ctx.createGain();
    highGain.gain.setValueAtTime(0.16, now);
    highGain.gain.exponentialRampToValueAtTime(0.001, now + 0.042);

    high.connect(highGain);
    highGain.connect(ctx.destination);
    high.start(now);
    high.stop(now + 0.046);
  }
}
