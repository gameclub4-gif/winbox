import express from 'express';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const PORT = Number(process.env.PORT) || 3000;
const MAX_FETCH_BYTES = 256 * 1024 * 1024; // 256 MB cap for proxied ROM/disk downloads

function isPrivateIp(ip: string): boolean {
  const normalized = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  const lower = ip.toLowerCase();
  return (
    lower === '::' ||
    lower === '::1' ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe80')
  );
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP/HTTPS URLs are supported');
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Local or internal hostnames are not allowed');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Private IP addresses are not allowed');
    return parsed;
  }
  const records = await dns.lookup(host, { all: true });
  if (!records.length || records.some((r) => isPrivateIp(r.address))) {
    throw new Error('Host resolves to a restricted network address');
  }
  return parsed;
}

async function fetchWithSafeRedirects(
  startUrl: string,
  maxRedirects = 4,
  clientSignal?: AbortSignal,
  headerTimeoutMs = 15000
): Promise<{ response: Response; finalUrl: string }> {
  let current = startUrl;
  for (let i = 0; i <= maxRedirects; i++) {
    const parsed = await assertSafePublicUrl(current);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error('Upstream request timed out')), headerTimeoutMs);
    const onClientAbort = () => ctrl.abort(new Error('Client aborted request'));
    if (clientSignal) {
      if (clientSignal.aborted) {
        clearTimeout(timer);
        throw new Error('Client aborted request');
      }
      clientSignal.addEventListener('abort', onClientAbort, { once: true });
    }
    let res: Response;
    try {
      res = await fetch(parsed.toString(), {
        redirect: 'manual',
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'Win95-Retro-Loader/1.0',
        },
      });
    } finally {
      clearTimeout(timer);
      if (clientSignal) clientSignal.removeEventListener('abort', onClientAbort);
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error('Redirect without location');
      current = new URL(loc, parsed).toString();
      continue;
    }
    return { response: res, finalUrl: parsed.toString() };
  }
  throw new Error('Too many redirects');
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/fetch-rom', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl || rawUrl.length > 2048) {
      res.status(400).json({ error: 'Missing or invalid url query parameter.' });
      return;
    }

    const clientCtrl = new AbortController();
    req.on('close', () => clientCtrl.abort());
    try {
      const { response, finalUrl } = await fetchWithSafeRedirects(rawUrl, 4, clientCtrl.signal);
      if (!response.ok) {
        res.status(response.status).json({ error: `Remote server returned HTTP ${response.status}` });
        return;
      }
      const ctype = (response.headers.get('content-type') || '').toLowerCase();
      if (ctype.includes('text/html') || ctype.includes('application/xhtml')) {
        res.status(415).json({ error: 'URL points to a web page (HTML) rather than a disk/ROM file.' });
        return;
      }
      const lenHeader = Number(response.headers.get('content-length') || 0);
      if (lenHeader > MAX_FETCH_BYTES) {
        res.status(413).json({ error: 'Remote file exceeds the 256 MB transfer limit.' });
        return;
      }

      const disp = response.headers.get('content-disposition') || '';
      const dispMatch = disp.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
      const urlName = decodeURIComponent(finalUrl.split('?')[0].split('/').pop() || 'software.bin');
      const safeName = (dispMatch?.[1] || urlName).replace(/[^a-zA-Z0-9._-]/g, '_');

      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Resolved-Filename', safeName);
      if (lenHeader > 0) res.setHeader('Content-Length', String(lenHeader));

      if (!response.body) {
        res.end();
        return;
      }

      let received = 0;
      const reader = response.body.getReader();
      req.on('close', () => {
        reader.cancel().catch(() => {});
      });

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > MAX_FETCH_BYTES) {
          reader.cancel().catch(() => {});
          res.destroy();
          return;
        }
        res.write(Buffer.from(value));
      }
      res.end();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Download failed';
      if (!res.headersSent) res.status(400).json({ error: msg });
      else res.end();
    }
  });

  const MAX_BROWSE_HTML = 15 * 1024 * 1024;
  const MAX_BROWSE_BIN = 64 * 1024 * 1024;

  const escAttr = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const NAV_BRIDGE_SCRIPT = `<script>(function(){try{document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;if(!a)return;var h=a.getAttribute('href')||'';if(!h||h.charAt(0)==='#'||/^(javascript:|mailto:|tel:|data:|blob:)/i.test(h))return;if(a.hasAttribute('download')||a.target==='_blank')return;e.preventDefault();window.parent.postMessage({type:'win95-browser-nav',url:a.href},'*');},true);document.addEventListener('submit',function(e){var f=e.target;if(!f||f.tagName!=='FORM')return;var m=(f.method||'get').toLowerCase();if(m!=='get')return;e.preventDefault();var u=new URL(f.action||location.href);var fd=new FormData(f);fd.forEach(function(v,k){if(typeof v==='string')u.searchParams.set(k,v);});window.parent.postMessage({type:'win95-browser-nav',url:u.toString()},'*');},true);}catch(_){}})();</script>`;

  app.get('/api/browse', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl || rawUrl.length > 2048) {
      res.status(400).json({ error: 'Missing or invalid url query parameter.' });
      return;
    }

    const clientCtrl = new AbortController();
    req.on('close', () => clientCtrl.abort());
    try {
      const { response, finalUrl } = await fetchWithSafeRedirects(rawUrl, 5, clientCtrl.signal);
      const rawType = response.headers.get('content-type') || 'application/octet-stream';
      const ctype = rawType.toLowerCase();
      const isPdf = ctype.includes('application/pdf') || /\.pdf([?#].*)?$/i.test(finalUrl);
      const isHtml = !isPdf && (ctype.includes('text/html') || ctype.includes('application/xhtml'));

      res.setHeader('X-Final-Url', finalUrl);
      res.setHeader('Access-Control-Expose-Headers', 'X-Final-Url, Content-Type');

      if (isHtml) {
        const buf = await response.arrayBuffer();
        if (buf.byteLength > MAX_BROWSE_HTML) {
          res.status(413).send('Page exceeds 15 MB limit.');
          return;
        }
        let html = new TextDecoder('utf-8', { fatal: false }).decode(buf);
        // Remove frame-blocking meta CSP if present
        html = html.replace(/<meta[^>]+http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, '');
        const injection = `<base href="${escAttr(finalUrl)}" target="_self">${NAV_BRIDGE_SCRIPT}`;
        if (/<head[^>]*>/i.test(html)) {
          html = html.replace(/<head[^>]*>/i, (m) => m + injection);
        } else if (/<html[^>]*>/i.test(html)) {
          html = html.replace(/<html[^>]*>/i, (m) => m + `<head>${injection}</head>`);
        } else {
          html = `<!doctype html><html><head>${injection}</head><body>${html}</body></html>`;
        }
        res.status(response.status);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(html);
        return;
      }

      const lenHeader = Number(response.headers.get('content-length') || 0);
      if (lenHeader > MAX_BROWSE_BIN) {
        res.status(413).json({ error: 'Remote resource exceeds 64 MB limit.' });
        return;
      }

      res.status(response.status);
      res.setHeader('Content-Type', isPdf ? 'application/pdf' : rawType);
      if (!response.body) {
        res.end();
        return;
      }

      let received = 0;
      const reader = response.body.getReader();
      req.on('close', () => {
        reader.cancel().catch(() => {});
      });
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > MAX_BROWSE_BIN) {
          reader.cancel().catch(() => {});
          res.destroy();
          return;
        }
        res.write(Buffer.from(value));
      }
      res.end();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load URL';
      if (!res.headersSent) {
        res.status(400).setHeader('Content-Type', 'text/html; charset=utf-8').send(
          `<!doctype html><html><body style="font-family:Tahoma,Arial,sans-serif;padding:24px;color:#000;background:#fff;"><h2>Cannot display page</h2><p>${escAttr(msg)}</p><p><code>${escAttr(rawUrl)}</code></p></body></html>`
        );
      } else {
        res.end();
      }
    }
  });

  type JokePayload = {
    id: string;
    category: string;
    source: string;
    setup: string;
    delivery: string;
    text: string;
  };

  const UNSAFE_JOKE_RE = /\b(fuck\w*|shit\w*|bitch\w*|asshole\w*|bastard\w*|cunt\w*|dick\w*|cock\w*|pussy\w*|slut\w*|whore\w*|porn\w*|nsfw|nude\w*|naked|sex\w*|erotic\w*|fetish\w*|orgasm\w*|masturbat\w*|rape\w*|molest\w*|pedophil\w*|suicid\w*|kill\s+myself|self[- ]?harm|nigger\w*|faggot\w*|retard\w*|cocaine|heroin|meth\b)\b/i;

  const cleanJokeText = (val: unknown): string => {
    if (typeof val !== 'string') return '';
    return val
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .trim();
  };

  const isSafeJoke = (joke: JokePayload): boolean => {
    const combined = `${joke.category} ${joke.setup} ${joke.delivery} ${joke.text}`.trim();
    if (!combined || combined.length > 750) return false;
    if (/<\/?(?:script|iframe|object|embed|style|svg)\b/i.test(combined)) return false;
    if (UNSAFE_JOKE_RE.test(combined)) return false;
    return true;
  };

  async function fetchJsonWithTimeout(url: string, headers: Record<string, string>, ms = 3800): Promise<unknown> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      const r = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json', 'User-Agent': 'WinBox95-OfficeAssistant/1.0', ...headers },
        signal: ctrl.signal,
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } finally {
      clearTimeout(timer);
    }
  }

  const JOKE_PROVIDERS: Array<{ key: 'jokeapi' | 'official' | 'dadjoke'; fetchJoke: () => Promise<JokePayload | null> }> = [
    {
      key: 'jokeapi',
      fetchJoke: async () => {
        const data = (await fetchJsonWithTimeout(
          'https://v2.jokeapi.dev/joke/Any?safe-mode&blacklistFlags=nsfw,religious,political,racist,sexist,explicit',
          {}
        )) as Record<string, unknown>;
        if (!data || data.error === true || data.safe === false) return null;
        const cat = cleanJokeText(data.category) || 'General';
        const rawId = typeof data.id === 'number' || typeof data.id === 'string' ? String(data.id) : String(Date.now());
        if (data.type === 'single') {
          const text = cleanJokeText(data.joke);
          if (!text) return null;
          return { id: `jokeapi:${rawId}`, category: `${cat} Joke`, source: 'JokeAPI', setup: '', delivery: '', text };
        }
        const setup = cleanJokeText(data.setup);
        const delivery = cleanJokeText(data.delivery);
        if (!setup || !delivery) return null;
        return { id: `jokeapi:${rawId}`, category: `${cat} Joke`, source: 'JokeAPI', setup, delivery, text: `${setup}\n${delivery}` };
      },
    },
    {
      key: 'official',
      fetchJoke: async () => {
        const data = (await fetchJsonWithTimeout('https://official-joke-api.appspot.com/random_joke', {})) as Record<string, unknown>;
        if (!data) return null;
        const setup = cleanJokeText(data.setup);
        const delivery = cleanJokeText(data.punchline);
        if (!setup || !delivery) return null;
        const rawType = cleanJokeText(data.type) || 'general';
        const cat = rawType.charAt(0).toUpperCase() + rawType.slice(1);
        const rawId = typeof data.id === 'number' || typeof data.id === 'string' ? String(data.id) : String(Date.now());
        return { id: `official:${rawId}`, category: `${cat} Joke`, source: 'Official Joke API', setup, delivery, text: `${setup}\n${delivery}` };
      },
    },
    {
      key: 'dadjoke',
      fetchJoke: async () => {
        const data = (await fetchJsonWithTimeout('https://icanhazdadjoke.com/', {})) as Record<string, unknown>;
        if (!data) return null;
        const text = cleanJokeText(data.joke);
        if (!text) return null;
        const rawId = cleanJokeText(data.id) || String(Date.now());
        return { id: `dadjoke:${rawId}`, category: 'Dad Joke', source: 'icanhazdadjoke', setup: '', delivery: '', text };
      },
    },
  ];

  app.get('/api/joke', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const rawAvoid = typeof req.query.avoid === 'string' ? req.query.avoid : '';
    const avoidSet = new Set(
      rawAvoid
        .split(',')
        .slice(0, 40)
        .map((s) => s.trim())
        .filter((s) => /^[a-zA-Z0-9:_-]{1,48}$/.test(s))
    );

    const rawPref = typeof req.query.provider === 'string' ? req.query.provider.trim().toLowerCase() : '';
    const ordered = [...JOKE_PROVIDERS].sort(() => Math.random() - 0.5);
    if (rawPref === 'jokeapi' || rawPref === 'official' || rawPref === 'dadjoke') {
      ordered.sort((a, b) => (a.key === rawPref ? -1 : b.key === rawPref ? 1 : 0));
    } else if (Math.random() < 0.45) {
      // Slightly favor JokeAPI while rotating across all three
      ordered.sort((a, b) => (a.key === 'jokeapi' ? -1 : b.key === 'jokeapi' ? 1 : 0));
    }

    let fallbackCandidate: JokePayload | null = null;
    for (const provider of ordered) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const joke = await provider.fetchJoke();
          if (!joke || !isSafeJoke(joke)) continue;
          if (!avoidSet.has(joke.id)) {
            res.json(joke);
            return;
          }
          if (!fallbackCandidate) fallbackCandidate = joke;
        } catch {
          break; // Move on to next upstream provider immediately on network/timeout error
        }
      }
    }

    if (fallbackCandidate) {
      res.json(fallbackCandidate);
      return;
    }

    res.status(503).json({
      error: 'Live joke services are currently unreachable.',
      offlineFallback: true,
    });
  });

  app.post('/api/gemini/word', express.json({ limit: '512kb' }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const rawHeaderKey = req.header('x-gemini-api-key');
    const userKey =
      typeof rawHeaderKey === 'string' && /^[\x21-\x7e]{1,256}$/.test(rawHeaderKey.trim())
        ? rawHeaderKey.trim()
        : '';
    const apiKey = userKey || (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(503).json({
        error: 'No Gemini API key saved. Click "Get key ↗" to create a free key and save it locally.',
      });
      return;
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const action = typeof body.action === 'string' ? body.action.trim() : '';
    const allowedActions = new Set([
      'paraphrase',
      'spellcheck',
      'autocomplete',
      'summarize',
      'expand',
      'bullets',
      'fix_tone',
      'custom',
    ]);
    if (!allowedActions.has(action)) {
      res.status(400).json({ error: 'Invalid Word AI pipeline action.' });
      return;
    }

    const rawText = typeof body.text === 'string' ? body.text.replace(/\r\n/g, '\n') : '';
    const text = rawText.slice(0, 24000);
    if (!text.trim() && action !== 'autocomplete') {
      res.status(400).json({ error: 'Please write or select some text in WinBox Word / Pad first.' });
      return;
    }

    const scope = body.scope === 'selection' ? 'selection' : 'document';
    const style = typeof body.style === 'string' && ['clear', 'formal', 'concise', 'friendly', 'vivid'].includes(body.style)
      ? body.style
      : 'clear';
    const customPrompt = typeof body.customPrompt === 'string' ? body.customPrompt.trim().slice(0, 300) : '';
    const contextBefore = typeof body.contextBefore === 'string' ? body.contextBefore.replace(/\r\n/g, '\n').slice(-1800) : '';

    if (action === 'custom' && !customPrompt) {
      res.status(400).json({ error: 'Enter a custom instruction first.' });
      return;
    }

    const styleDesc: Record<string, string> = {
      clear: 'clear, natural, polished prose',
      formal: 'professional, formal business prose',
      concise: 'tight, concise, direct wording',
      friendly: 'warm, approachable, reader-friendly tone',
      vivid: 'engaging, expressive, vivid language',
    };

    let taskPrompt = '';
    switch (action) {
      case 'paraphrase':
        taskPrompt = `Paraphrase and rewrite the ${scope} below into ${styleDesc[style] || 'clear, polished prose'}. Preserve the exact meaning, numbers, names, and paragraph breaks. Put ONLY the rewritten text in "result", and a brief 1-sentence summary of improvements in "notes".`;
        break;
      case 'spellcheck':
        taskPrompt = `Perform a thorough spelling, grammar, and punctuation correction on the ${scope} below. Preserve the author's voice, meaning, language(s), and paragraph breaks. Put ONLY the corrected text in "result", and list key corrections briefly in "notes" (or state "No issues found." if already clean).`;
        break;
      case 'autocomplete':
        taskPrompt = `Continue writing naturally right from the cursor/end of the ${scope === 'selection' ? 'selected passage' : 'document'} below (2 to 4 natural sentences or completing the unfinished thought). Match the existing language, style, and tone. Put ONLY the new continuation text (without repeating existing text) in "result", and a brief note in "notes".`;
        break;
      case 'summarize':
        taskPrompt = `Summarize the ${scope} below cleanly with a crisp overview and key bullet takeaways (using "• " bullets). Preserve the source language. Put the ready-to-insert summary in "result", and word/topic focus in "notes".`;
        break;
      case 'expand':
        taskPrompt = `Expand and enrich the ${scope} below with clear supporting detail, smooth transitions, and well-structured prose while keeping all original facts intact. Put ONLY the expanded text in "result", and a short summary of what was added in "notes".`;
        break;
      case 'bullets':
        taskPrompt = `Convert the ${scope} below into clean, scannable bullet points (starting each line with "• "). Keep every key detail. Put the bullet list in "result", and a brief note in "notes".`;
        break;
      case 'fix_tone':
        taskPrompt = `Proofread and elevate the ${scope} below into ${styleDesc[style] || 'professional prose'}, fixing grammar and flow simultaneously. Put ONLY the polished text in "result", and a short note in "notes".`;
        break;
      case 'custom':
        taskPrompt = `Apply this user instruction to the ${scope} below: "${customPrompt}". Keep the output clean and ready to paste straight into a word processor document. Put ONLY the final document text in "result", and a brief note in "notes".`;
        break;
    }

    const contents = action === 'autocomplete'
      ? `${taskPrompt}\n\n--- TEXT UP TO CURSOR ---\n${contextBefore || text || '(empty document — write a helpful opening paragraph)'}`
      : `${taskPrompt}\n\n--- ${scope.toUpperCase()} TEXT ---\n${text}`;

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents,
        config: {
          systemInstruction:
            'You are the WinBox Word AI writing assistant. Output strict JSON matching the schema. Never wrap "result" in markdown code fences or conversational filler unless formatting requires it. Respect the document language (including English, Greek, etc.).',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              result: {
                type: Type.STRING,
                description: 'The clean processed text ready to replace or insert into the WinBox Word / Pad document.',
              },
              notes: {
                type: Type.STRING,
                description: 'A brief 1-sentence explanation of changes made.',
              },
            },
          },
        },
      });

      const rawJson = (response.text ?? '{}').trim();
      let parsed: { result?: string; notes?: string } = {};
      try {
        parsed = JSON.parse(rawJson);
      } catch {
        parsed = { result: rawJson, notes: 'Completed.' };
      }

      const resultText = typeof parsed.result === 'string' ? parsed.result : '';
      const notesText = typeof parsed.notes === 'string' ? parsed.notes : 'Completed.';
      if (!resultText.trim()) {
        res.status(502).json({ error: 'Gemini returned an empty result. Please try again.' });
        return;
      }

      res.json({
        result: resultText,
        notes: notesText,
        action,
        scope,
        model: 'gemini-4-hydrogen',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini request failed.';
      const lower = msg.toLowerCase();
      if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403') || lower.includes('401')) {
        res.status(403).json({
          error: 'Gemini API key was rejected. Please verify your key from aistudio.google.com/api-keys.',
        });
        return;
      }
      if (lower.includes('resource_exhausted') || lower.includes('429')) {
        res.status(429).json({
          error: 'Gemini quota limit reached (429). Please check your Settings > Secrets quota or retry shortly.',
        });
        return;
      }
      res.status(500).json({ error: msg });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use('/assets', express.static(path.join(distDir, 'assets'), { maxAge: '7d', immutable: true }));
    app.use(express.static(distDir, { maxAge: 0 }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Windows 95 server listening on http://localhost:${PORT}`);
  });
}

startServer();
