import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json({ limit: '2mb' }));

const PORT = Number(process.env.PORT) || 3000;
const TAVUS_API_KEY = process.env.TAVUS_API_KEY || '';
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || '';
const TAVUS_BASE = 'https://tavusapi.com/v2';
const OPENROUTER_BASE = 'https://openrouter.ai/api/v1';

// Servir o Web App / PWA estático (nenhum segredo no frontend)
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    tavusConfigured: Boolean(TAVUS_API_KEY),
    openRouterConfigured: Boolean(OPENROUTER_API_KEY)
  });
});

// --- OpenRouter Secure Proxy Endpoints ---

app.get('/api/openrouter/models', async (_req, res) => {
  try {
    const headers = {};
    if (OPENROUTER_API_KEY) {
      headers.Authorization = `Bearer ${OPENROUTER_API_KEY}`;
    }
    const resp = await fetch(`${OPENROUTER_BASE}/models`, { headers });
    const data = await resp.json();
    if (!resp.ok) {
      return res.status(resp.status).json({ error: data.error?.message || 'Erro ao buscar modelos OpenRouter.' });
    }
    const models = (data.data || []).map((m) => {
      const promptPrice = Number(m.pricing?.prompt || 0) * 1_000_000;
      const completionPrice = Number(m.pricing?.completion || 0) * 1_000_000;
      const inputMods = m.architecture?.input_modalities || [];
      const outputMods = m.architecture?.output_modalities || [];
      const isFree =
        (promptPrice === 0 && completionPrice === 0) ||
        String(m.id || '').endsWith(':free');
      return {
        id: m.id,
        name: m.name || m.id,
        contextLength: m.context_length || 0,
        isFree,
        promptPricePerMillion: promptPrice,
        completionPricePerMillion: completionPrice,
        supportsTextOutput: outputMods.length === 0 || outputMods.includes('text'),
        supportsAudioInput: inputMods.includes('audio'),
        supportsAudioOutput: outputMods.includes('audio')
      };
    });
    models.sort((a, b) => Number(b.isFree) - Number(a.isFree) || a.name.localeCompare(b.name));
    res.json({ models });
  } catch (err) {
    res.status(502).json({ error: err.message || 'Falha de rede ao consultar OpenRouter.' });
  }
});

app.post('/api/openrouter/test', async (_req, res) => {
  if (!OPENROUTER_API_KEY) {
    return res.status(400).json({
      success: false,
      message: 'OPENROUTER_API_KEY não configurada no servidor backend (.env).'
    });
  }
  try {
    const resp = await fetch(`${OPENROUTER_BASE}/auth/key`, {
      headers: { Authorization: `Bearer ${OPENROUTER_API_KEY}` }
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return res.status(resp.status).json({
        success: false,
        message: json.error?.message || `OpenRouter recusou a chave (${resp.status}).`
      });
    }
    res.json({
      success: true,
      message: 'Conexão com OpenRouter validada com segurança no backend.',
      keyLabel: json.data?.label || 'Servidor'
    });
  } catch (err) {
    res.status(502).json({ success: false, message: err.message || 'Erro ao testar OpenRouter.' });
  }
});

app.post('/api/openrouter/chat', async (req, res) => {
  if (!OPENROUTER_API_KEY) {
    return res.status(500).json({ error: 'OPENROUTER_API_KEY não configurada no backend.' });
  }
  const { model, messages } = req.body || {};
  if (!model || !Array.isArray(messages)) {
    return res.status(400).json({ error: 'Parâmetros model e messages são obrigatórios.' });
  }

  try {
    const upstream = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${OPENROUTER_API_KEY}`,
        'HTTP-Referer': 'https://aura-assistant.local',
        'X-Title': 'Aura Virtual Assistant PWA'
      },
      body: JSON.stringify({ model, messages, stream: true })
    });

    if (!upstream.ok || !upstream.body) {
      const errText = await upstream.text();
      return res.status(upstream.status).send(errText || 'Erro OpenRouter.');
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');

    const reader = upstream.body.getReader();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
    res.end();
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).json({ error: err.message || 'Erro no streaming OpenRouter.' });
    } else {
      res.end();
    }
  }
});

// --- Tavus CVI Secure Proxy Endpoints ---

function requireTavusKey(res) {
  if (!TAVUS_API_KEY) {
    res.status(500).json({ error: 'TAVUS_API_KEY não configurada no backend.' });
    return false;
  }
  return true;
}

async function fetchTavusReplica(replicaId) {
  const headers = { 'x-api-key': TAVUS_API_KEY };
  let resp = await fetch(`${TAVUS_BASE}/replicas/${encodeURIComponent(replicaId)}`, { headers });
  if (resp.status === 404) {
    resp = await fetch(`${TAVUS_BASE}/faces/${encodeURIComponent(replicaId)}`, { headers });
  }
  const text = await resp.text();
  let json = {};
  try { json = JSON.parse(text); } catch (_) {}
  return { ok: resp.ok, status: resp.status, json, raw: text };
}

app.get('/api/tavus/replicas/:id/validate', async (req, res) => {
  if (!requireTavusKey(res)) return;
  const replicaId = (req.params.id || '').trim();
  if (!replicaId) {
    return res.status(400).json({ error: 'replica_id obrigatório.' });
  }
  try {
    const result = await fetchTavusReplica(replicaId);
    if (!result.ok) {
      return res.status(result.status).json({
        error: result.json.message || `Réplica '${replicaId}' não encontrada ou inacessível.`
      });
    }
    return res.json(result.json);
  } catch (err) {
    return res.status(502).json({ error: err.message || 'Erro ao consultar API Tavus.' });
  }
});

app.post('/api/tavus/conversations/start', async (req, res) => {
  if (!requireTavusKey(res)) return;
  if (!OPENROUTER_API_KEY) {
    return res.status(500).json({ error: 'OPENROUTER_API_KEY não configurada no backend.' });
  }

  const {
    replica_id = '',
    persona_name = 'Aura',
    system_prompt = 'Você é Aura, uma assistente virtual falando português brasileiro (pt-BR).',
    chat_model_id = 'google/gemini-2.0-flash-exp:free',
    pipeline_mode = 'full',
    voice_id = '',
    custom_greeting = 'Olá! Como posso ajudar hoje?',
    languages = ['pt']
  } = req.body || {};

  if (!replica_id) {
    return res.status(400).json({ error: 'replica_id obrigatório.' });
  }

  try {
    const check = await fetchTavusReplica(replica_id);
    if (!check.ok) {
      return res.status(check.status).json({
        error: `Réplica '${replica_id}' indisponível. Nenhuma substituição automática aplicada.`
      });
    }

    let effectiveMode = pipeline_mode === 'echo' ? 'echo' : 'full';
    const buildPersonaPayload = (mode) => ({
      persona_name: mode === 'echo' ? `${persona_name} (Echo)` : persona_name,
      default_replica_id: replica_id,
      pipeline_mode: mode,
      ...(mode === 'full' ? { system_prompt } : {}),
      layers: {
        ...(mode === 'full'
          ? {
              llm: {
                model: chat_model_id || 'google/gemini-2.0-flash-exp:free',
                base_url: 'https://openrouter.ai/api/v1',
                api_key: OPENROUTER_API_KEY,
                speculative_inference: true
              },
              stt: { stt_engine: 'tavus-auto' }
            }
          : {}),
        tts: {
          tts_engine: 'tavus-auto',
          ...(voice_id ? { voice_id } : {})
        }
      }
    });

    let personaResp = await fetch(`${TAVUS_BASE}/personas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': TAVUS_API_KEY },
      body: JSON.stringify(buildPersonaPayload(effectiveMode))
    });

    if (!personaResp.ok && effectiveMode === 'full') {
      effectiveMode = 'echo';
      personaResp = await fetch(`${TAVUS_BASE}/personas`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': TAVUS_API_KEY },
        body: JSON.stringify(buildPersonaPayload('echo'))
      });
    }

    const personaJson = await personaResp.json();
    if (!personaResp.ok) {
      return res.status(personaResp.status).json({
        error: personaJson.message || 'Falha ao criar Persona/PAL Tavus.'
      });
    }

    const personaId = personaJson.persona_id || personaJson.pal_id;
    const convResp = await fetch(`${TAVUS_BASE}/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': TAVUS_API_KEY },
      body: JSON.stringify({
        replica_id,
        persona_id: personaId,
        conversation_name: `Aura pt-BR (${persona_name})`,
        ...(effectiveMode === 'full' ? { custom_greeting } : {}),
        properties: {
          languages,
          max_call_duration: 600
        }
      })
    });

    const convJson = await convResp.json();
    if (!convResp.ok) {
      return res.status(convResp.status).json({
        error: convJson.message || 'Falha ao iniciar conversa Tavus.'
      });
    }

    return res.json({
      conversation_id: convJson.conversation_id,
      conversation_url: convJson.conversation_url,
      persona_id: personaId,
      replica_id,
      pipeline_mode: effectiveMode
    });
  } catch (err) {
    return res.status(502).json({ error: err.message || 'Erro interno ao iniciar sessão Tavus.' });
  }
});

app.post('/api/tavus/conversations/end', async (req, res) => {
  if (!requireTavusKey(res)) return;
  const { conversation_id } = req.body || {};
  if (!conversation_id) {
    return res.status(400).json({ error: 'conversation_id obrigatório.' });
  }
  try {
    const resp = await fetch(`${TAVUS_BASE}/conversations/${encodeURIComponent(conversation_id)}/end`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': TAVUS_API_KEY },
      body: '{}'
    });
    if (!resp.ok && resp.status !== 404) {
      const errJson = await resp.json().catch(() => ({}));
      return res.status(resp.status).json({ error: errJson.message || 'Erro ao encerrar conversa.' });
    }
    return res.json({ ended: true, conversation_id });
  } catch (err) {
    return res.status(502).json({ error: err.message || 'Erro ao encerrar conversa Tavus.' });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Aura PWA & Secure Proxy running on http://0.0.0.0:${PORT}`);
});
