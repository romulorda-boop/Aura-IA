/**
 * Analisador de fonemas/visemas pt-BR para sincronização labial em tempo real no Web App/PWA.
 * Sincronizado com eventos onboundary da Web Speech Synthesis e ritmo real das sílabas.
 */
export function visemeForPtBrChar(ch) {
  const c = (ch || '').toLowerCase();
  if ('aáàâã'.includes(c)) return { sil: 0.08, aa: 0.92, E: 0, I: 0, O: 0, U: 0, FF: 0, PP: 0 };
  if ('eéê'.includes(c)) return { sil: 0.14, aa: 0, E: 0.86, I: 0, O: 0, U: 0, FF: 0, PP: 0 };
  if ('iíy'.includes(c)) return { sil: 0.18, aa: 0, E: 0, I: 0.82, O: 0, U: 0, FF: 0, PP: 0 };
  if ('oóôõ'.includes(c)) return { sil: 0.14, aa: 0, E: 0, I: 0, O: 0.86, U: 0, FF: 0, PP: 0 };
  if ('uúü'.includes(c)) return { sil: 0.18, aa: 0, E: 0, I: 0, O: 0, U: 0.82, FF: 0, PP: 0 };
  if ('fv'.includes(c)) return { sil: 0.25, aa: 0, E: 0, I: 0, O: 0, U: 0, FF: 0.75, PP: 0 };
  if ('pbm'.includes(c)) return { sil: 0.15, aa: 0, E: 0, I: 0, O: 0, U: 0, FF: 0, PP: 0.85 };
  if (' .,!?;:\n'.includes(c)) return { sil: 1, aa: 0, E: 0, I: 0, O: 0, U: 0, FF: 0, PP: 0 };
  return { sil: 0.42, aa: 0.24, E: 0.34, I: 0, O: 0, U: 0, FF: 0, PP: 0 };
}

export class PtBrWordLipSyncDriver {
  constructor(onVisemeFrame) {
    this.onVisemeFrame = onVisemeFrame;
    this.timer = null;
  }

  driveWord(word, rate = 1.0) {
    this.stop();
    const chars = Array.from(word || '').filter((c) => /\S/.test(c));
    if (!chars.length) {
      this.onVisemeFrame({ sil: 1, aa: 0, E: 0, I: 0, O: 0, U: 0, FF: 0, PP: 0 });
      return;
    }
    let idx = 0;
    const stepMs = Math.max(42, Math.round(78 / Math.max(0.6, rate)));
    const tick = () => {
      if (idx >= chars.length) {
        this.onVisemeFrame({ sil: 0.75, aa: 0.12, E: 0.13, I: 0, O: 0, U: 0, FF: 0, PP: 0 });
        this.timer = null;
        return;
      }
      this.onVisemeFrame(visemeForPtBrChar(chars[idx++]));
      this.timer = setTimeout(tick, stepMs);
    };
    tick();
  }

  stop() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.onVisemeFrame({ sil: 1, aa: 0, E: 0, I: 0, O: 0, U: 0, FF: 0, PP: 0 });
  }
}
