import { Anime2DAvatarEngine } from './avatar-2d.js';
import { PtBrWordLipSyncDriver } from './lipsync.js';

const STORAGE_KEY = 'aura_pwa_state_v1';

const defaultState = {
  avatarMode: '2d',
  quality: 'economic',
  glbUrl: '',
  replicaId: 'r4b03c679d42',
  chatModel: '',
  freeOnly: true,
  voiceUri: '',
  speechRate: 1.0,
  volume: 0.9,
  memoryEnabled: true,
  personaName: 'Clara',
  personaInstructions: 'Empática, natural, fala português brasileiro (pt-BR) de forma acolhedora e concisa para voz.',
  messages: [],
  memories: []
};

let state = loadState();
let assistantStatus = 'idle';
let continuousMode = false;
let recognition = null;
let silenceTimer = null;
let activeStreamController = null;
let activeTavus = null;
let dailyCall = null;
let threeCtx = null;
let avatar2d = null;
let modelsCatalog = [];
let ptBrVoices = [];
let deferredInstallPrompt = null;
let lowFpsCount = 0;

const $ = (id) => document.getElementById(id);
const canvas2d = $('pwa-2d-canvas');
const canvas3d = $('pwa-3d-canvas');
const videoEl = $('tavus-video');
const audioEl = $('tavus-audio');

const lipSync = new PtBrWordLipSyncDriver((weights) => {
  if (avatar2d) avatar2d.setVisemes(weights);
  if (threeCtx && threeCtx.morphTargets) {
    for (const { mesh, dict } of threeCtx.morphTargets) {
      const openVal = Math.min(1, weights.aa * 0.9 + weights.E * 0.55 + weights.O * 0.7);
      ['viseme_aa', 'jawOpen', 'mouthOpen'].forEach((k) => {
        if (dict[k] !== undefined) mesh.morphTargetInfluences[dict[k]] = openVal;
      });
      if (dict.viseme_O !== undefined) mesh.morphTargetInfluences[dict.viseme_O] = weights.O;
      if (dict.viseme_U !== undefined) mesh.morphTargetInfluences[dict.viseme_U] = weights.U;
    }
  }
});

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...defaultState, ...JSON.parse(raw) } : { ...defaultState };
  } catch {
    return { ...defaultState };
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {}
}

function setStatus(next) {
  assistantStatus = next;
  const labels = {
    idle: 'Aguardando',
    listening: 'Escutando',
    thinking: 'Pensando',
    speaking: 'Falando',
    error: 'Erro'
  };
  $('state-label').textContent = labels[next] || 'Aguardando';
  $('state-dot').className = `dot ${next}`;
  $('interrupt-btn').style.display = next === 'speaking' || next === 'thinking' ? 'inline-flex' : 'none';
  if (avatar2d) avatar2d.setState(next);
}

function showError(msg) {
  $('error-text').textContent = msg;
  $('error-banner').classList.add('visible');
  setStatus('error');
}

function clearError() {
  $('error-banner').classList.remove('visible');
  if (assistantStatus === 'error') setStatus('idle');
}

function updateBadge(fps = 0) {
  const modeLabel = state.avatarMode === '2d'
    ? '2D Anime'
    : activeTavus ? '3D Tavus' : threeCtx ? '3D GLB' : '3D Realista';
  const qLabel = state.quality === 'quality' ? 'Qualidade' : state.quality === 'balanced' ? 'Equilibrado' : 'Econômico';
  $('mode-badge').textContent = `${modeLabel} • ${qLabel}${fps > 0 ? ` • ${fps}fps` : ''}`;
}

function onFpsSample(fps) {
  updateBadge(fps);
  if (fps > 0 && fps < 18 && state.quality !== 'economic') {
    lowFpsCount++;
    if (lowFpsCount >= 4) {
      state.quality = state.quality === 'quality' ? 'balanced' : 'economic';
      saveState();
      if (avatar2d) avatar2d.setQuality(state.quality);
      $('cfg-quality').value = state.quality;
      lowFpsCount = 0;
    }
  } else {
    lowFpsCount = 0;
  }
}

function dispose3d() {
  if (!threeCtx) return;
  cancelAnimationFrame(threeCtx.rafId);
  threeCtx.scene.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      list.forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
    }
  });
  threeCtx.renderer.dispose();
  threeCtx = null;
}

async function applyAvatarMode() {
  if (state.avatarMode === '2d') {
    if (activeTavus) await endTavusSession();
    dispose3d();
    canvas3d.classList.remove('active');
    videoEl.classList.remove('active');
    canvas2d.classList.add('active');
    $('tavus-card').classList.remove('visible');
    if (!avatar2d) {
      avatar2d = new Anime2DAvatarEngine(canvas2d, onFpsSample);
    }
    avatar2d.setQuality(state.quality);
    avatar2d.setState(assistantStatus);
    avatar2d.start();
  } else {
    if (avatar2d) {
      avatar2d.stop();
      avatar2d = null;
    }
    canvas2d.classList.remove('active');
    if (activeTavus) {
      videoEl.classList.add('active');
      $('tavus-card').classList.remove('visible');
    } else if (state.glbUrl) {
      await loadGlb(state.glbUrl);
    } else {
      $('tavus-card').classList.add('visible');
    }
  }
  updateBadge();
}

async function loadGlb(url) {
  dispose3d();
  if (!url) return;
  try {
    const THREE = await import('https://unpkg.com/three@0.170.0/build/three.module.js');
    const { GLTFLoader } = await import('https://unpkg.com/three@0.170.0/examples/jsm/loaders/GLTFLoader.js');
    $('tavus-card').classList.remove('visible');
    canvas3d.classList.add('active');
    const renderer = new THREE.WebGLRenderer({ canvas: canvas3d, antialias: state.quality !== 'economic', alpha: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(state.quality === 'quality' ? 1.5 : state.quality === 'balanced' ? 1.25 : 1.0);
    renderer.setSize(canvas3d.clientWidth || 360, canvas3d.clientHeight || 400, false);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, (canvas3d.clientWidth || 360) / (canvas3d.clientHeight || 400), 0.1, 30);
    camera.position.set(0, 1.48, 2.2);
    scene.add(new THREE.HemisphereLight(0xfff4ea, 0x1e293b, 1.35));
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(url);
    scene.add(gltf.scene);
    const morphTargets = [];
    gltf.scene.traverse((o) => {
      if (o.isMesh && o.morphTargetDictionary && o.morphTargetInfluences) {
        morphTargets.push({ mesh: o, dict: o.morphTargetDictionary });
      }
    });
    threeCtx = { renderer, scene, camera, morphTargets, rafId: null };
    const loop = (now) => {
      if (!threeCtx) return;
      threeCtx.rafId = requestAnimationFrame(loop);
      gltf.scene.rotation.y = Math.sin(now * 0.0007) * 0.05;
      renderer.render(scene, camera);
    };
    threeCtx.rafId = requestAnimationFrame(loop);
  } catch (err) {
    canvas3d.classList.remove('active');
    $('tavus-card').classList.add('visible');
    showError('Erro ao carregar GLB 3D: ' + err.message);
  }
}

function renderMessages() {
  const container = $('messages-list');
  container.innerHTML = '';
  for (const m of state.messages) {
    const div = document.createElement('div');
    div.className = `msg ${m.role}`;
    const body = document.createElement('div');
    body.textContent = m.content;
    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    const time = document.createElement('span');
    time.textContent = m.time || '';
    meta.appendChild(time);
    if (m.role === 'assistant' && m.content) {
      const rep = document.createElement('button');
      rep.className = 'btn';
      rep.style.minHeight = '28px';
      rep.style.padding = '2px 8px';
      rep.textContent = 'Repetir';
      rep.onclick = () => speakTextPtBr(m.content);
      meta.appendChild(rep);
    }
    div.appendChild(body);
    div.appendChild(meta);
    container.appendChild(div);
  }
  container.scrollTop = container.scrollHeight;
}

function loadVoices() {
  if (!('speechSynthesis' in window)) return;
  const all = window.speechSynthesis.getVoices();
  ptBrVoices = all.filter((v) => v.lang.toLowerCase().startsWith('pt'));
  const sel = $('cfg-voice');
  sel.innerHTML = '';
  if (!ptBrVoices.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'Voz padrão do sistema (pt-BR)';
    sel.appendChild(opt);
    return;
  }
  for (const v of ptBrVoices) {
    const opt = document.createElement('option');
    opt.value = v.voiceURI;
    opt.textContent = `${v.name} (${v.lang})`;
    if (v.voiceURI === state.voiceUri) opt.selected = true;
    sel.appendChild(opt);
  }
}

function speakTextPtBr(text) {
  return new Promise((resolve) => {
    if (!text || !('speechSynthesis' in window)) {
      resolve();
      return;
    }
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(text.replace(/[*_`#]/g, ''));
    utt.lang = 'pt-BR';
    utt.rate = state.speechRate;
    utt.volume = state.volume;
    const match = ptBrVoices.find((v) => v.voiceURI === state.voiceUri) || ptBrVoices.find((v) => v.lang === 'pt-BR');
    if (match) utt.voice = match;
    setStatus('speaking');
    utt.onboundary = (ev) => {
      if (ev.name === 'word') {
        const chunk = text.slice(ev.charIndex).split(/\s+/)[0];
        lipSync.driveWord(chunk, state.speechRate);
      }
    };
    utt.onend = () => {
      lipSync.stop();
      setStatus('idle');
      resolve();
    };
    utt.onerror = () => {
      lipSync.stop();
      setStatus('idle');
      resolve();
    };
    window.speechSynthesis.speak(utt);
  });
}

function interruptAllSpeech() {
  if (activeStreamController) {
    activeStreamController.abort();
    activeStreamController = null;
  }
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  lipSync.stop();
  if (dailyCall) {
    dailyCall.sendAppMessage({ message_type: 'conversation', event_type: 'conversation.interrupt', conversation_id: activeTavus?.conversation_id || '' }, '*');
  }
  setStatus('idle');
}

async function sendUserText(raw) {
  const text = (raw || '').trim();
  if (!text) return;
  clearError();
  interruptAllSpeech();

  const time = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  state.messages.push({ role: 'user', content: text, time });
  if (state.memoryEnabled && /(meu nome é|me chamo|gosto de|moro em)/i.test(text)) {
    state.memories.push(text);
  }
  saveState();
  renderMessages();

  if (activeTavus && activeTavus.pipeline_mode === 'full' && dailyCall) {
    setStatus('thinking');
    dailyCall.sendAppMessage({
      message_type: 'conversation',
      event_type: 'conversation.respond',
      conversation_id: activeTavus.conversation_id,
      properties: { text }
    }, '*');
    return;
  }

  setStatus('thinking');
  const assistantMsg = { role: 'assistant', content: '…', time };
  state.messages.push(assistantMsg);
  renderMessages();

  const model = state.chatModel || modelsCatalog.find((m) => m.isFree && m.supportsTextOutput)?.id || 'google/gemini-2.0-flash-exp:free';
  const sysPrompt = `Você é ${state.personaName}, mulher adulta virtual falando português brasileiro (pt-BR). ${state.personaInstructions}` +
    (state.memoryEnabled && state.memories.length ? `\nMemória: ${state.memories.slice(-8).join('; ')}` : '');
  const payloadMsgs = [
    { role: 'system', content: sysPrompt },
    ...state.messages.slice(-12, -1).map((m) => ({ role: m.role, content: m.content }))
  ];

  activeStreamController = new AbortController();
  try {
    const resp = await fetch('/api/openrouter/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages: payloadMsgs }),
      signal: activeStreamController.signal
    });
    if (!resp.ok || !resp.body) {
      throw new Error(await resp.text() || `HTTP ${resp.status}`);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let full = '';
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const jsonStr = line.slice(5).trim();
        if (jsonStr === '[DONE]') continue;
        try {
          const parsed = JSON.parse(jsonStr);
          const delta = parsed.choices?.[0]?.delta?.content || '';
          if (delta) {
            full += delta;
            assistantMsg.content = full;
            renderMessages();
          }
        } catch {}
      }
    }
    saveState();
    if (activeTavus && dailyCall) {
      dailyCall.sendAppMessage({
        message_type: 'conversation',
        event_type: 'conversation.echo',
        conversation_id: activeTavus.conversation_id,
        properties: { modality: 'text', text: full, done: true }
      }, '*');
    } else {
      await speakTextPtBr(full);
      if (continuousMode) startVoiceRecognition();
    }
  } catch (err) {
    if (err.name !== 'AbortError') {
      assistantMsg.content = 'Erro: ' + err.message;
      renderMessages();
      showError(err.message);
    }
  } finally {
    activeStreamController = null;
  }
}

function startVoiceRecognition() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    showError('Reconhecimento de voz Web Speech indisponível neste navegador.');
    return;
  }
  if (recognition) {
    try { recognition.stop(); } catch {}
  }
  recognition = new SR();
  recognition.lang = 'pt-BR';
  recognition.interimResults = true;
  recognition.continuous = false;
  let finalText = '';

  setStatus('listening');
  $('mic-btn').classList.add('active-mic');

  recognition.onresult = (ev) => {
    clearTimeout(silenceTimer);
    let interim = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      if (ev.results[i].isFinal) finalText += ev.results[i][0].transcript + ' ';
      else interim += ev.results[i][0].transcript;
    }
    $('text-input').value = (finalText + interim).trim();
    silenceTimer = setTimeout(() => { try { recognition.stop(); } catch {} }, 1600);
  };
  recognition.onend = () => {
    $('mic-btn').classList.remove('active-mic');
    const captured = finalText.trim() || $('text-input').value.trim();
    $('text-input').value = '';
    if (captured) sendUserText(captured);
    else setStatus('idle');
  };
  recognition.onerror = () => {
    $('mic-btn').classList.remove('active-mic');
    setStatus('idle');
  };
  recognition.start();
}

async function validateReplica() {
  const id = state.replicaId.trim() || 'r4b03c679d42';
  $('tavus-card-desc').textContent = `Validando réplica ${id} na Tavus…`;
  try {
    const resp = await fetch(`/api/tavus/replicas/${encodeURIComponent(id)}/validate`);
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    $('tavus-card-desc').textContent = `Réplica ${data.replica_name || id} verificada (${data.status}). Pronta para iniciar.`;
  } catch (err) {
    $('tavus-card-desc').textContent = err.message;
    showError(err.message);
  }
}

async function startTavusSession() {
  try {
    if (!window.DailyIframe) {
      await new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = 'https://unpkg.com/@daily-co/daily-js';
        s.onload = res;
        s.onerror = () => rej(new Error('Falha ao carregar Daily WebRTC SDK.'));
        document.head.appendChild(s);
      });
    }
    $('tavus-card-desc').textContent = 'Criando sessão Tavus CVI…';
    const resp = await fetch('/api/tavus/conversations/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        replica_id: state.replicaId,
        persona_name: state.personaName,
        system_prompt: `Você é ${state.personaName}, assistente virtual falando português brasileiro (pt-BR). ${state.personaInstructions}`,
        chat_model_id: state.chatModel || 'google/gemini-2.0-flash-exp:free',
        languages: ['pt']
      })
    });
    const session = await resp.json();
    if (!resp.ok) throw new Error(session.error || 'Erro ao iniciar Tavus.');

    activeTavus = session;
    $('tavus-card').classList.remove('visible');
    $('end-tavus-btn').style.display = 'inline-flex';
    videoEl.classList.add('active');

    dailyCall = window.DailyIframe.createCallObject({ audioSource: session.pipeline_mode === 'full', videoSource: false });
    dailyCall.on('track-started', (ev) => {
      if (ev.participant?.local) return;
      if (ev.track.kind === 'video') {
        videoEl.srcObject = new MediaStream([ev.track]);
        videoEl.play().catch(() => {});
      } else if (ev.track.kind === 'audio') {
        audioEl.srcObject = new MediaStream([ev.track]);
        audioEl.volume = state.volume;
        audioEl.play().catch(() => {});
      }
    });
    dailyCall.on('app-message', (ev) => {
      const d = ev?.data;
      if (!d) return;
      if (d.event_type === 'conversation.started_speaking') setStatus('speaking');
      if (d.event_type === 'conversation.stopped_speaking') setStatus('idle');
    });
    await dailyCall.join({ url: session.conversation_url });
    updateBadge();
  } catch (err) {
    showError(err.message);
  }
}

async function endTavusSession() {
  if (dailyCall) {
    try { await dailyCall.leave(); await dailyCall.destroy(); } catch {}
    dailyCall = null;
  }
  if (activeTavus?.conversation_id) {
    await fetch('/api/tavus/conversations/end', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversation_id: activeTavus.conversation_id })
    }).catch(() => {});
  }
  activeTavus = null;
  videoEl.classList.remove('active');
  $('end-tavus-btn').style.display = 'none';
  await applyAvatarMode();
}

async function refreshModels() {
  try {
    const resp = await fetch('/api/openrouter/models');
    const data = await resp.json();
    modelsCatalog = data.models || [];
    const sel = $('cfg-model');
    sel.innerHTML = '';
    const filtered = modelsCatalog.filter((m) => m.supportsTextOutput && (!state.freeOnly || m.isFree)).slice(0, 40);
    for (const m of filtered) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = `${m.isFree ? '[GRÁTIS] ' : ''}${m.name}`;
      if (m.id === state.chatModel) opt.selected = true;
      sel.appendChild(opt);
    }
    if (!state.chatModel && filtered.length) {
      state.chatModel = filtered[0].id;
      sel.value = state.chatModel;
      saveState();
    }
  } catch {}
}

// --- Eventos de Interface ---
$('send-btn').onclick = () => {
  const val = $('text-input').value;
  $('text-input').value = '';
  sendUserText(val);
};
$('text-input').onkeydown = (e) => { if (e.key === 'Enter') $('send-btn').click(); };
$('mic-btn').onclick = () => startVoiceRecognition();
$('continuous-btn').onclick = () => {
  continuousMode = !continuousMode;
  $('continuous-btn').textContent = continuousMode ? 'Pausar Contínuo' : 'Conversa Contínua';
  if (continuousMode) startVoiceRecognition();
  else interruptAllSpeech();
};
$('interrupt-btn').onclick = () => interruptAllSpeech();
$('dismiss-error-btn').onclick = clearError;
$('mode-pill-btn').onclick = async () => {
  state.avatarMode = state.avatarMode === '2d' ? '3d' : '2d';
  $('cfg-avatar-mode').value = state.avatarMode;
  saveState();
  await applyAvatarMode();
};
$('validate-replica-btn').onclick = validateReplica;
$('start-tavus-btn').onclick = startTavusSession;
$('end-tavus-btn').onclick = endTavusSession;
$('settings-btn').onclick = () => $('settings-modal').classList.add('open');
$('close-settings-btn').onclick = () => $('settings-modal').classList.remove('open');
$('volume-btn').onclick = () => $('settings-modal').classList.add('open');

$('cfg-avatar-mode').value = state.avatarMode;
$('cfg-avatar-mode').onchange = async (e) => { state.avatarMode = e.target.value; saveState(); await applyAvatarMode(); };
$('cfg-quality').value = state.quality;
$('cfg-quality').onchange = (e) => { state.quality = e.target.value; saveState(); if (avatar2d) avatar2d.setQuality(state.quality); updateBadge(); };
$('cfg-glb-url').value = state.glbUrl;
$('cfg-glb-url').onchange = (e) => { state.glbUrl = e.target.value.trim(); saveState(); if (state.avatarMode === '3d') applyAvatarMode(); };
$('cfg-replica-id').value = state.replicaId;
$('cfg-replica-id').onchange = (e) => { state.replicaId = e.target.value.trim() || 'r4b03c679d42'; saveState(); };
$('cfg-free-only').checked = state.freeOnly;
$('cfg-free-only').onchange = (e) => { state.freeOnly = e.target.checked; saveState(); refreshModels(); };
$('cfg-model').onchange = (e) => { state.chatModel = e.target.value; saveState(); };
$('cfg-voice').onchange = (e) => { state.voiceUri = e.target.value; saveState(); };
$('cfg-rate').value = state.speechRate;
$('cfg-rate-val').textContent = `${state.speechRate.toFixed(1)}x`;
$('cfg-rate').oninput = (e) => { state.speechRate = Number(e.target.value); $('cfg-rate-val').textContent = `${state.speechRate.toFixed(1)}x`; saveState(); };
$('cfg-volume').value = state.volume;
$('cfg-vol-val').textContent = `${Math.round(state.volume * 100)}%`;
$('cfg-volume').oninput = (e) => { state.volume = Number(e.target.value); audioEl.volume = state.volume; $('cfg-vol-val').textContent = `${Math.round(state.volume * 100)}%`; saveState(); };
$('cfg-persona-name').value = state.personaName;
$('cfg-persona-name').onchange = (e) => { state.personaName = e.target.value.trim() || 'Clara'; $('persona-title').textContent = state.personaName; saveState(); };
$('cfg-persona-prompt').value = state.personaInstructions;
$('cfg-persona-prompt').onchange = (e) => { state.personaInstructions = e.target.value; saveState(); };
$('cfg-memory-enabled').checked = state.memoryEnabled;
$('cfg-memory-enabled').onchange = (e) => { state.memoryEnabled = e.target.checked; saveState(); };
$('cfg-wipe-btn').onclick = () => { state.messages = []; state.memories = []; saveState(); renderMessages(); };
$('cfg-refresh-models-btn').onclick = refreshModels;
$('cfg-test-or-btn').onclick = async () => {
  const r = await fetch('/api/openrouter/test', { method: 'POST' });
  const j = await r.json();
  $('cfg-conn-status').textContent = j.message;
};

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  $('install-pwa-btn').style.display = 'inline-flex';
});
$('install-pwa-btn').onclick = async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  $('install-pwa-btn').style.display = 'none';
};

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
if ('speechSynthesis' in window) {
  window.speechSynthesis.onvoiceschanged = loadVoices;
  loadVoices();
}

$('persona-title').textContent = state.personaName;
renderMessages();
refreshModels();
applyAvatarMode();
