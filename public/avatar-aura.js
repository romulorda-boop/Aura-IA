const ASSETS = {
  portrait: '/assets/aistudio/Avatar_Aura_34e2ab6c.jpg',
  mouths: '/assets/aistudio/file_00000000b5ac820ebd1e47b0a769c27b_546d1598.png',
  eyes: '/assets/aistudio/file_000000006998820e9081010d095b0c20_640acf28.png',
  brows: '/assets/aistudio/file_000000004cb0820eaa1fcefae5aceca6_b70cb2d6.png',
};

const MOUTH_COLS = [11, 316, 621, 924, 1228];
const MOUTH_ROWS = [78, 402, 722];
const MOUTH_SW = 296;
const MOUTH_SH = 246;

const EYE_COLS = [19, 531, 1043];
const EYE_ROWS = [258, 706];
const EYE_SW = 475;
const EYE_SH = 137;

const BROW_COLS = [12, 530, 1040];
const BROW_ROWS = [200, 665];
const BROW_SW = 486;
const BROW_SH = 124;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Falha ao carregar imagem: ${src}`));
    img.src = src;
  });
}

export class SpriteAuraAvatarEngine {
  constructor(canvas, onFpsSample) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.onFpsSample = onFpsSample;
    this.running = false;
    this.rafId = null;

    this.state = 'idle';
    this.emotion = 'neutral';
    this.targetFps = 24;
    this.dprScale = 1.0;

    this.visemes = { sil: 1, aa: 0, E: 0, I: 0, O: 0, U: 0, FF: 0, PP: 0 };
    this.smoothVisemes = { ...this.visemes };

    this.time = 0;
    this.lastDrawTime = 0;
    this.fpsCounter = 0;
    this.fpsTimer = 0;

    this.blinkTimer = 2.6;
    this.blinkPhase = 0; // 0 = open, 1 = half, 2 = closed
    this.gazeCell = [0, 0]; // [row, col]
    this.gazeTimer = 2.2;

    this.images = null;
    this.loading = false;
    this.scratchEye = document.createElement('canvas');
    this.scratchEye.width = EYE_SW;
    this.scratchEye.height = EYE_SH;
    this.scratchMouth = document.createElement('canvas');
    this.scratchMouth.width = MOUTH_SW;
    this.scratchMouth.height = MOUTH_SH;

    this._onResize = () => this.resize();
  }

  async ensureLoaded() {
    if (this.images || this.loading) return;
    this.loading = true;
    try {
      const [portrait, mouths, eyes, brows] = await Promise.all([
        loadImage(ASSETS.portrait),
        loadImage(ASSETS.mouths),
        loadImage(ASSETS.eyes),
        loadImage(ASSETS.brows),
      ]);
      this.images = { portrait, mouths, eyes, brows };
    } catch (err) {
      console.error(err);
    } finally {
      this.loading = false;
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.resize();
    this.ensureLoaded();
    window.addEventListener('resize', this._onResize);
    this.lastDrawTime = performance.now();
    this.fpsTimer = this.lastDrawTime;
    this.fpsCounter = 0;

    const loop = (now) => {
      if (!this.running) return;
      this.rafId = requestAnimationFrame(loop);
      const minInterval = 1000 / Math.max(15, this.targetFps);
      if (now - this.lastDrawTime < minInterval * 0.92) return;
      const dt = Math.min(0.08, (now - this.lastDrawTime) / 1000);
      this.lastDrawTime = now;

      this.update(dt);
      this.render();

      this.fpsCounter++;
      if (now - this.fpsTimer >= 1000) {
        if (this.onFpsSample) {
          this.onFpsSample(Math.round((this.fpsCounter * 1000) / (now - this.fpsTimer)));
        }
        this.fpsCounter = 0;
        this.fpsTimer = now;
      }
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this._onResize);
  }

  setQuality(qualityName) {
    if (qualityName === 'quality') {
      this.targetFps = 60;
      this.dprScale = Math.min(window.devicePixelRatio || 1, 1.5);
    } else if (qualityName === 'balanced') {
      this.targetFps = 30;
      this.dprScale = Math.min(window.devicePixelRatio || 1, 1.25);
    } else {
      this.targetFps = 24;
      this.dprScale = 1.0;
    }
    this.resize();
  }

  setState(stateName) {
    this.state = stateName || 'idle';
  }

  setEmotion(emotionName) {
    this.emotion = emotionName || 'neutral';
  }

  setVisemes(weights) {
    if (!weights) return;
    this.visemes = {
      sil: Number(weights.sil) || 0,
      aa: Number(weights.aa) || 0,
      E: Number(weights.E) || 0,
      I: Number(weights.I) || 0,
      O: Number(weights.O) || 0,
      U: Number(weights.U) || 0,
      FF: Number(weights.FF) || 0,
      PP: Number(weights.PP) || 0,
    };
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(240, Math.floor((rect.width || window.innerWidth) * this.dprScale));
    const h = Math.max(240, Math.floor((rect.height || window.innerHeight) * this.dprScale));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  update(dt) {
    this.time += dt;
    const lerpRate = Math.min(1, dt * 24);
    for (const key of Object.keys(this.smoothVisemes)) {
      this.smoothVisemes[key] += (this.visemes[key] - this.smoothVisemes[key]) * lerpRate;
    }

    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0) {
      const elapsed = -this.blinkTimer;
      if (elapsed < 0.05) this.blinkPhase = 1;
      else if (elapsed < 0.14) this.blinkPhase = 2;
      else if (elapsed < 0.19) this.blinkPhase = 1;
      else {
        this.blinkPhase = 0;
        this.blinkTimer = 2.2 + Math.random() * 3.4;
      }
    }

    this.gazeTimer -= dt;
    if (this.gazeTimer <= 0) {
      if (this.state === 'thinking') {
        const r = Math.random();
        this.gazeCell = r < 0.55 ? [1, 2] : r < 0.8 ? [1, 0] : [1, 1];
      } else if (this.state === 'listening') {
        this.gazeCell = [0, 0];
      } else {
        const r = Math.random();
        this.gazeCell = r < 0.65 ? [0, 0] : r < 0.8 ? [1, 0] : r < 0.95 ? [1, 1] : [0, 1];
      }
      this.gazeTimer = 1.4 + Math.random() * 2.4;
    }
  }

  pickEyeCell() {
    if (this.blinkPhase === 2) return [0, 2];
    if (this.blinkPhase === 1) return [0, 1];
    return this.gazeCell;
  }

  pickBrowCell() {
    if (this.state === 'thinking' || this.emotion === 'thoughtful') return [1, 0];
    if (this.state === 'listening') return [0, 1];
    if (this.emotion === 'surprised') return [0, 2];
    if (this.emotion === 'happy' || this.state === 'speaking') {
      return Math.sin(this.time * 2.2) > 0.35 ? [0, 1] : [1, 2];
    }
    if (this.emotion === 'sad') return [1, 1];
    return [0, 0];
  }

  pickMouthCell() {
    const v = this.smoothVisemes;
    const energy = v.aa + v.E + v.I + v.O + v.U + v.FF + v.PP;
    if (this.state !== 'speaking' && energy < 0.12) {
      return this.emotion === 'happy' ? [0, 4] : [0, 0];
    }
    if (v.sil > 0.72 && energy < 0.35) return [2, 2];

    const candidates = [
      ['aa', v.aa],
      ['E', v.E],
      ['I', v.I],
      ['O', v.O],
      ['U', v.U],
      ['FF', v.FF],
      ['PP', v.PP],
    ];
    candidates.sort((a, b) => b[1] - a[1]);
    const [top, val] = candidates[0];

    if (val < 0.16) return [2, 2];
    if (top === 'aa') return val > 0.62 ? [0, 2] : [1, 4];
    if (top === 'E') return val > 0.55 ? [0, 3] : [2, 3];
    if (top === 'I') return val > 0.52 ? [0, 4] : [2, 0];
    if (top === 'O') return val > 0.52 ? [1, 0] : [2, 1];
    if (top === 'U') return [1, 1];
    if (top === 'FF') return [0, 1];
    if (top === 'PP') return [1, 2];
    return [2, 4];
  }

  drawFeatheredPatch(targetCtx, img, sx, sy, sw, sh, dx, dy, dw, dh, scratchCanvas, rxRatio = 0.48, ryRatio = 0.46) {
    const sctx = scratchCanvas.getContext('2d');
    sctx.clearRect(0, 0, sw, sh);
    sctx.globalCompositeOperation = 'source-over';
    sctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

    sctx.globalCompositeOperation = 'destination-in';
    const cx = sw * 0.5;
    const cy = sh * 0.5;
    const radius = Math.max(sw * rxRatio, sh * ryRatio);
    sctx.save();
    sctx.translate(cx, cy);
    sctx.scale(1, (sh * ryRatio) / (sw * rxRatio));
    const grad = sctx.createRadialGradient(0, 0, sw * rxRatio * 0.45, 0, 0, sw * rxRatio);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(0.75, 'rgba(0,0,0,0.92)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    sctx.fillStyle = grad;
    sctx.beginPath();
    sctx.arc(0, 0, radius, 0, Math.PI * 2);
    sctx.fill();
    sctx.restore();
    sctx.globalCompositeOperation = 'source-over';

    targetCtx.drawImage(scratchCanvas, 0, 0, sw, sh, dx, dy, dw, dh);
  }

  render() {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (!ctx || w === 0 || h === 0) return;

    const bg = ctx.createRadialGradient(w * 0.5, h * 0.35, w * 0.04, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
    bg.addColorStop(0, '#222831');
    bg.addColorStop(0.6, '#121824');
    bg.addColorStop(1, '#070B14');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    if (!this.images) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Carregando avatar Aura…', w * 0.5, h * 0.5);
      return;
    }

    const { portrait, mouths, eyes, brows } = this.images;
    const pw = portrait.naturalWidth || 740;
    const ph = portrait.naturalHeight || 740;

    const talkEnergy =
      this.smoothVisemes.aa + this.smoothVisemes.E + this.smoothVisemes.O + this.smoothVisemes.U;
    const breath = Math.sin(this.time * 1.8) * 2.5;
    const bob =
      this.state === 'speaking'
        ? Math.sin(this.time * 4.5) * (1.2 + talkEnergy * 2.2)
        : Math.sin(this.time * 1.2) * 1.4;
    const tilt =
      this.state === 'listening'
        ? 0.018 + Math.sin(this.time * 1.1) * 0.008
        : this.state === 'thinking'
          ? -0.02 + Math.sin(this.time * 0.9) * 0.007
          : Math.sin(this.time * 0.8) * 0.01;

    // Escala responsiva mantendo o rosto da Aura sempre centralizado e nítido
    const baseScale = Math.max(w / pw, h / ph) * 1.03;
    const drawW = pw * baseScale;
    const drawH = ph * baseScale;
    const offsetX = (w - drawW) * 0.5;
    const offsetY = Math.min(0, (h - drawH) * 0.36);

    ctx.save();
    ctx.translate(w * 0.5, h * 0.5 + breath + bob);
    ctx.rotate(tilt);
    ctx.translate(-w * 0.5, -h * 0.5);

    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(baseScale, baseScale);

    // 1. Retrato base da Aura (740 x 740)
    ctx.drawImage(portrait, 0, 0, pw, ph);

    // 2. Sobreposição dos olhos (piscadas + direção do olhar)
    const [eyeR, eyeC] = this.pickEyeCell();
    if (eyeR !== 0 || eyeC !== 0) {
      const esx = EYE_COLS[eyeC];
      const esy = EYE_ROWS[eyeR];
      const eyeScale = 0.463;
      const edw = EYE_SW * eyeScale;
      const edh = EYE_SH * eyeScale;
      const edx = 374.4 - 237.1 * eyeScale;
      const edy = 257.4 - 42 * eyeScale;
      this.drawFeatheredPatch(ctx, eyes, esx, esy, EYE_SW, EYE_SH, edx, edy, edw, edh, this.scratchEye, 0.49, 0.46);
    }

    // 3. Sobreposição de sobrancelhas expressivas quando muda a expressão
    const [browR, browC] = this.pickBrowCell();
    if (browR !== 0 || browC !== 0) {
      // Suaviza levemente as sobrancelhas estáticas sob a nova expressão
      for (const bx of [311, 434]) {
        const skinPatch = ctx.createRadialGradient(bx, 225, 4, bx, 225, 42);
        skinPatch.addColorStop(0, 'rgba(223, 185, 165, 0.92)');
        skinPatch.addColorStop(0.65, 'rgba(223, 185, 165, 0.65)');
        skinPatch.addColorStop(1, 'rgba(223, 185, 165, 0)');
        ctx.fillStyle = skinPatch;
        ctx.beginPath();
        ctx.ellipse(bx, 225, 42, 16, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      const bsx = BROW_COLS[browC];
      const bsy = BROW_ROWS[browR];
      const browScale = 0.44;
      const bdw = BROW_SW * browScale;
      const bdh = BROW_SH * browScale;
      const bdx = 372.8 - bdw * 0.5;
      const bdy = browR === 0 ? 225.5 - 38.5 : 225.5 - 35.2;
      ctx.drawImage(brows, bsx, bsy, BROW_SW, BROW_SH, bdx, bdy, bdw, bdh);
    }

    // 4. Sobreposição da boca (15 visemas para lip-sync pt-BR)
    const [mR, mC] = this.pickMouthCell();
    if (mR !== 0 || mC !== 0 || this.state === 'speaking') {
      const msx = MOUTH_COLS[mC];
      const msy = MOUTH_ROWS[mR];
      const mouthScale = 0.429;
      const mdw = MOUTH_SW * mouthScale;
      const mdh = MOUTH_SH * mouthScale;
      const mdx = 369 - 142 * mouthScale;
      const mdy = 391 - 105 * mouthScale;
      this.drawFeatheredPatch(ctx, mouths, msx, msy, MOUTH_SW, MOUTH_SH, mdx, mdy, mdw, mdh, this.scratchMouth, 0.46, 0.45);
    }

    ctx.restore();
    ctx.restore();

    // Halo sutil de status ao redor do palco
    const stateColors = {
      idle: 'rgba(56, 189, 248, 0.08)',
      listening: 'rgba(16, 185, 129, 0.18)',
      thinking: 'rgba(245, 158, 11, 0.16)',
      speaking: 'rgba(139, 92, 246, 0.18)',
      error: 'rgba(244, 63, 94, 0.18)',
    };
    const ring = ctx.createRadialGradient(w * 0.5, h * 0.45, Math.min(w, h) * 0.28, w * 0.5, h * 0.45, Math.max(w, h) * 0.68);
    ring.addColorStop(0, 'rgba(0,0,0,0)');
    ring.addColorStop(1, stateColors[this.state] || stateColors.idle);
    ctx.fillStyle = ring;
    ctx.fillRect(0, 0, w, h);
  }
}
