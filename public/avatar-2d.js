export class Anime2DAvatarEngine {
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

    this.blinkTimer = 2.4;
    this.blinkAmount = 0;
    this.gazeX = 0;
    this.gazeY = 0;
    this.targetGazeX = 0;
    this.targetGazeY = 0;
    this.gazeTimer = 1.8;

    this._onResize = () => this.resize();
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.resize();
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

  setState(stateName) { this.state = stateName || 'idle'; }
  setEmotion(emotionName) { this.emotion = emotionName || 'neutral'; }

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
    const lerpRate = Math.min(1, dt * 22);
    for (const key of Object.keys(this.smoothVisemes)) {
      this.smoothVisemes[key] += (this.visemes[key] - this.smoothVisemes[key]) * lerpRate;
    }

    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0) {
      const blinkPhase = -this.blinkTimer;
      const duration = 0.17;
      if (blinkPhase < duration) {
        this.blinkAmount = Math.sin((blinkPhase / duration) * Math.PI);
      } else {
        this.blinkAmount = 0;
        this.blinkTimer = 2.1 + Math.random() * 3.2;
      }
    }

    this.gazeTimer -= dt;
    if (this.gazeTimer <= 0) {
      if (this.state === 'thinking') {
        this.targetGazeX = (Math.random() > 0.5 ? 1 : -1) * 0.45;
        this.targetGazeY = -0.35;
      } else if (this.state === 'listening') {
        this.targetGazeX = (Math.random() - 0.5) * 0.14;
        this.targetGazeY = -0.05;
      } else {
        this.targetGazeX = (Math.random() - 0.5) * 0.28;
        this.targetGazeY = (Math.random() - 0.5) * 0.16;
      }
      this.gazeTimer = 1.2 + Math.random() * 2.4;
    }
    const gazeLerp = Math.min(1, dt * 6);
    this.gazeX += (this.targetGazeX - this.gazeX) * gazeLerp;
    this.gazeY += (this.targetGazeY - this.gazeY) * gazeLerp;
  }

  render() {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (!ctx || w === 0 || h === 0) return;

    const bg = ctx.createRadialGradient(w * 0.5, h * 0.34, w * 0.04, w * 0.5, h * 0.45, Math.max(w, h) * 0.72);
    bg.addColorStop(0, '#1B253A');
    bg.addColorStop(0.55, '#0D1322');
    bg.addColorStop(1, '#060910');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const stateColors = {
      idle: 'rgba(56, 189, 248, 0.12)',
      listening: 'rgba(16, 185, 129, 0.18)',
      thinking: 'rgba(245, 158, 11, 0.16)',
      speaking: 'rgba(139, 92, 246, 0.20)',
      error: 'rgba(244, 63, 94, 0.18)',
    };
    const aura = ctx.createRadialGradient(w * 0.5, h * 0.42, 10, w * 0.5, h * 0.42, Math.min(w, h) * 0.46);
    aura.addColorStop(0, stateColors[this.state] || stateColors.idle);
    aura.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, w, h);

    const scale = Math.min(w / 420, h / 540);
    const breath = Math.sin(this.time * 1.9) * 3.2;
    const talkEnergy =
      this.smoothVisemes.aa + this.smoothVisemes.E + this.smoothVisemes.O + this.smoothVisemes.U;
    const headBob =
      this.state === 'speaking'
        ? Math.sin(this.time * 4.4) * (1.5 + talkEnergy * 2.5)
        : Math.sin(this.time * 1.3) * 1.6;
    const headTilt =
      this.state === 'listening'
        ? 0.045 + Math.sin(this.time * 1.1) * 0.015
        : this.state === 'thinking'
          ? -0.055 + Math.sin(this.time * 0.9) * 0.012
          : Math.sin(this.time * 0.85) * 0.022;
    const hairSway = Math.sin(this.time * 1.65) * 6 + headTilt * 38;

    ctx.save();
    ctx.translate(w * 0.5, h * 0.56 + breath);
    ctx.scale(scale, scale);

    this.drawBackHair(ctx, hairSway, headBob);
    this.drawTorsoAndOutfit(ctx, breath);

    ctx.save();
    ctx.translate(0, -82 + headBob);
    ctx.rotate(headTilt);

    this.drawNeckAndCollarShadow(ctx);
    this.drawEars(ctx);
    this.drawFaceBase(ctx);
    this.drawFrecklesAndBlush(ctx);
    this.drawEyes(ctx);
    this.drawEyebrows(ctx);
    this.drawNose(ctx);
    this.drawMouth(ctx);
    this.drawFrontHairAndBangs(ctx, hairSway);

    ctx.restore();
    ctx.restore();
  }

  drawBackHair(ctx, sway, headBob) {
    const grad = ctx.createLinearGradient(0, -230, 0, 210);
    grad.addColorStop(0, '#B93E18');
    grad.addColorStop(0.45, '#D8572A');
    grad.addColorStop(1, '#8E2D14');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-78, -165 + headBob);
    ctx.bezierCurveTo(-132, -90, -148 + sway * 0.5, 40, -118 + sway, 195);
    ctx.bezierCurveTo(-78, 222, -30, 220, 0, 212);
    ctx.bezierCurveTo(30, 220, 78, 222, 118 + sway, 195);
    ctx.bezierCurveTo(148 + sway * 0.5, 40, 132, -90, 78, -165 + headBob);
    ctx.bezierCurveTo(44, -222 + headBob, -44, -222 + headBob, -78, -165 + headBob);
    ctx.closePath();
    ctx.fill();
  }

  drawTorsoAndOutfit(ctx, breath) {
    ctx.fillStyle = '#FCE3D6';
    ctx.fillRect(-26, -42, 52, 58);

    const shirtGrad = ctx.createLinearGradient(0, -10, 0, 215);
    shirtGrad.addColorStop(0, '#FAF7F2');
    shirtGrad.addColorStop(0.6, '#EFE9DF');
    shirtGrad.addColorStop(1, '#DDD4C6');
    ctx.fillStyle = shirtGrad;
    ctx.beginPath();
    ctx.moveTo(-34, -2);
    ctx.bezierCurveTo(-82, 10, -112, 48, -124, 215);
    ctx.lineTo(124, 215);
    ctx.bezierCurveTo(112, 48, 82, 10, 34, -2);
    ctx.quadraticCurveTo(0, 28, -34, -2);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#E6DFF5';
    ctx.beginPath();
    ctx.ellipse(0, 28 + breath * 0.2, 8, 5, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  drawNeckAndCollarShadow(ctx) {
    ctx.fillStyle = '#F7D2C2';
    ctx.beginPath();
    ctx.roundRect(-20, 44, 40, 46, 12);
    ctx.fill();
  }

  drawEars(ctx) {
    ctx.fillStyle = '#FADAC9';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(side * 66, 8, 9, 16, side * 0.14, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawFaceBase(ctx) {
    const skinGrad = ctx.createRadialGradient(0, -10, 12, 0, 4, 88);
    skinGrad.addColorStop(0, '#FFF1EA');
    skinGrad.addColorStop(0.75, '#FCE2D4');
    skinGrad.addColorStop(1, '#F3C7B6');
    ctx.fillStyle = skinGrad;
    ctx.beginPath();
    ctx.moveTo(0, -80);
    ctx.bezierCurveTo(56, -80, 70, -34, 65, 12);
    ctx.bezierCurveTo(60, 46, 28, 68, 0, 71);
    ctx.bezierCurveTo(-28, 68, -60, 46, -65, 12);
    ctx.bezierCurveTo(-70, -34, -56, -80, 0, -80);
    ctx.closePath();
    ctx.fill();
  }

  drawFrecklesAndBlush(ctx) {
    for (const side of [-1, 1]) {
      const blush = ctx.createRadialGradient(side * 35, 16, 2, side * 35, 16, 20);
      blush.addColorStop(0, 'rgba(244, 124, 124, 0.34)');
      blush.addColorStop(1, 'rgba(244, 124, 124, 0)');
      ctx.fillStyle = blush;
      ctx.beginPath();
      ctx.arc(side * 35, 16, 20, 0, Math.PI * 2);
      ctx.fill();
    }
    const pts = [[-38, 12], [-31, 16], [-25, 11], [-34, 21], [-22, 18], [-15, 10], [-7, 8], [0, 7], [7, 9], [15, 10], [22, 18], [25, 11], [31, 16], [38, 12], [34, 21]];
    ctx.fillStyle = 'rgba(176, 94, 62, 0.42)';
    for (const [fx, fy] of pts) {
      ctx.beginPath();
      ctx.arc(fx, fy, 1.35, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawEyes(ctx) {
    const openScale = Math.max(0.06, 1 - this.blinkAmount);
    const happySquint = this.emotion === 'happy' ? 0.85 : 1.0;
    const eyeHeightFactor = openScale * happySquint;

    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(side * 27, -4);
      if (eyeHeightFactor < 0.16) {
        ctx.strokeStyle = '#3B1E28';
        ctx.lineWidth = 3.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-16, 2);
        ctx.quadraticCurveTo(0, 7, 16, 2);
        ctx.stroke();
        ctx.restore();
        continue;
      }

      ctx.save();
      ctx.scale(1, eyeHeightFactor);
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.ellipse(0, 0, 16.5, 14.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.clip();

      const ix = this.gazeX * 5.5;
      const iy = this.gazeY * 4.0;
      const irisGrad = ctx.createRadialGradient(ix, iy - 3, 2, ix, iy, 12);
      irisGrad.addColorStop(0, '#4C1D95');
      irisGrad.addColorStop(0.55, '#7C3AED');
      irisGrad.addColorStop(0.92, '#A78BFA');
      irisGrad.addColorStop(1, '#3B0764');
      ctx.fillStyle = irisGrad;
      ctx.beginPath();
      ctx.ellipse(ix, iy, 10.5, 12.2, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#1E0836';
      ctx.beginPath();
      ctx.ellipse(ix, iy + 0.5, 4.4, 5.2, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.beginPath();
      ctx.arc(ix - 3.6, iy - 4.2, 2.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = '#311622';
      ctx.lineWidth = 3.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-17, -1 * eyeHeightFactor);
      ctx.quadraticCurveTo(0, -16 * eyeHeightFactor, 17, 0);
      ctx.stroke();
      ctx.restore();
    }
  }

  drawEyebrows(ctx) {
    const lift = this.emotion === 'surprised' ? -5 : this.emotion === 'thoughtful' ? -2 : this.emotion === 'sad' ? 2 : 0;
    ctx.strokeStyle = '#9C3416';
    ctx.lineWidth = 2.8;
    ctx.lineCap = 'round';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * 13, -24 + lift);
      ctx.quadraticCurveTo(side * 27, -29 + lift, side * 41, -23 + lift);
      ctx.stroke();
    }
  }

  drawNose(ctx) {
    ctx.strokeStyle = 'rgba(166, 98, 82, 0.55)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-1.2, 11);
    ctx.quadraticCurveTo(1.8, 16, -0.5, 19);
    ctx.stroke();
  }

  drawMouth(ctx) {
    const v = this.smoothVisemes;
    const openness = Math.min(1, v.aa * 0.95 + v.E * 0.58 + v.O * 0.72 + v.U * 0.44 + v.I * 0.35 + v.FF * 0.22);
    const roundness = Math.min(1, v.O * 0.85 + v.U * 1.0);
    const stretch = Math.min(1, v.I * 0.85 + v.E * 0.6 + (this.emotion === 'happy' ? 0.45 : 0));
    const closedPress = Math.min(1, v.PP * 0.9 + v.FF * 0.5);

    const my = 38;
    const baseWidth = 13.5 + stretch * 5.5 - roundness * 5.8;
    const openHeight = Math.max(0, openness * 13.5 * (1 - closedPress * 0.75));
    const smileLift = this.emotion === 'sad' ? 2.5 : this.emotion === 'happy' ? -4.2 : -1.5;

    if (openHeight < 1.3) {
      ctx.strokeStyle = v.FF > 0.3 ? '#C26A6A' : '#A64D52';
      ctx.lineWidth = v.PP > 0.35 ? 2.8 : 2.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-baseWidth, my + smileLift * 0.4);
      ctx.quadraticCurveTo(0, my + 2.2 - smileLift * 0.5, baseWidth, my + smileLift * 0.4);
      ctx.stroke();
      return;
    }

    ctx.fillStyle = '#7C2032';
    ctx.beginPath();
    ctx.moveTo(-baseWidth, my);
    ctx.quadraticCurveTo(0, my - openHeight * 0.35, baseWidth, my);
    ctx.quadraticCurveTo(0, my + openHeight * 1.15, -baseWidth, my);
    ctx.closePath();
    ctx.fill();

    if (openHeight > 4.2) {
      ctx.fillStyle = '#DC6C7E';
      ctx.beginPath();
      ctx.ellipse(0, my + openHeight * 0.52, baseWidth * 0.52, openHeight * 0.32, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = '#9E464D';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(-baseWidth, my);
    ctx.quadraticCurveTo(0, my - openHeight * 0.35, baseWidth, my);
    ctx.quadraticCurveTo(0, my + openHeight * 1.15, -baseWidth, my);
    ctx.stroke();
  }

  drawFrontHairAndBangs(ctx, sway) {
    const hairGrad = ctx.createLinearGradient(0, -98, 0, 88);
    hairGrad.addColorStop(0, '#DF5E2E');
    hairGrad.addColorStop(0.55, '#C94920');
    hairGrad.addColorStop(1, '#9E3415');
    ctx.fillStyle = hairGrad;

    ctx.beginPath();
    ctx.moveTo(-72, -16);
    ctx.bezierCurveTo(-76, -78, -36, -104, 0, -102);
    ctx.bezierCurveTo(36, -104, 76, -78, 72, -16);
    ctx.bezierCurveTo(64, -44, 42, -56, 20, -26);
    ctx.bezierCurveTo(10, -48, 2, -62, -2, -24);
    ctx.bezierCurveTo(-18, -56, -46, -54, -72, -16);
    ctx.closePath();
    ctx.fill();

    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * 62, -45);
      ctx.bezierCurveTo(side * 86, -4, side * 90 + sway * 0.25, 62, side * 66 + sway * 0.45, 130);
      ctx.bezierCurveTo(side * 54 + sway * 0.35, 84, side * 56, 24, side * 54, -20);
      ctx.closePath();
      ctx.fill();
    }
  }
}
