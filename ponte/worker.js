// Ponte Prescrição GO (vgo-ponte).
// Publicada pela Cloudflare a partir da branch main (wrangler.jsonc na raiz).
// Desde a v35 a própria ponte guarda o último envio de cada perfil (cifrado no celular),
// porque o ntfy.sh devolvia 429: todo o tráfego das pontes Cloudflare sai pelos mesmos IPs
// e o limite do ntfy por IP acabava estourando por causa de outros sites.
//   PUT  /vgo-...  guarda o envio do celular (substitui o anterior)
//   GET  /vgo-...  o computador lê o último envio (404 se não houver ou se tiver mais de 12 h)
//   POST /vgo-...  repassa ao ntfy.sh (só as sugestões, que são raras)
import { DurableObject } from 'cloudflare:workers';

const ORIGEM = 'https://laercioalf.github.io';
const VALIDADE = 12 * 3600e3;
const MAX = 1.5e6; // bytes
const CORS = {
  'Access-Control-Allow-Origin': ORIGEM,
  'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Filename, Title, Tags, Content-Type',
  'Access-Control-Expose-Headers': 'X-Hora',
  'Access-Control-Max-Age': '86400'
};
const resp = (body, status = 200, extra = {}) =>
  new Response(body, { status, headers: { ...CORS, 'Cache-Control': 'no-store', ...extra } });

export class Caixa extends DurableObject {
  async guardar(txt) {
    const t = Date.now();
    await this.ctx.storage.put({ txt, t });
    await this.ctx.storage.setAlarm(t + VALIDADE);
    return t;
  }
  async ler() {
    const { txt, t } = Object.fromEntries(await this.ctx.storage.get(['txt', 't']));
    if (!txt || Date.now() - t > VALIDADE) return null;
    return { txt, t };
  }
  async alarm() { await this.ctx.storage.deleteAll(); }
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return resp(null);
    const topic = new URL(req.url).pathname.slice(1);
    if (!/^vgo-[a-z0-9-]+$/.test(topic) || req.headers.get('Origin') !== ORIGEM) return resp('nao permitido', 403);
    const caixa = env.CAIXA.get(env.CAIXA.idFromName(topic));

    if (req.method === 'PUT') {
      const txt = await req.text();
      if (!txt || txt.length > MAX) return resp('tamanho invalido', 413);
      const t = await caixa.guardar(txt);
      return resp(JSON.stringify({ ok: true, t }), 200, { 'Content-Type': 'application/json' });
    }
    if (req.method === 'GET') {
      const d = await caixa.ler();
      if (!d) return resp('vazio', 404);
      return resp(d.txt, 200, { 'Content-Type': 'text/plain', 'X-Hora': String(d.t) });
    }
    if (req.method === 'POST') {
      const h = {};
      for (const k of ['Filename', 'Title', 'Tags']) { const v = req.headers.get(k); if (v) h[k] = v; }
      const r = await fetch('https://ntfy.sh/' + topic, { method: 'POST', headers: h, body: await req.arrayBuffer() });
      return resp(await r.text(), r.status);
    }
    return resp('nao permitido', 405);
  }
};
