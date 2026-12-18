// Ponte Prescrição GO (vgo-ponte).
// Publicada pela Cloudflare a partir da branch main (wrangler.jsonc na raiz).
// Desde a v35 a própria ponte guarda o último envio de cada perfil (cifrado no celular),
// porque o ntfy.sh devolvia 429: todo o tráfego das pontes Cloudflare sai pelos mesmos IPs
// e o limite do ntfy por IP acabava estourando por causa de outros sites.
//   PUT  /vgo-...  guarda o envio do celular (substitui o anterior)
//   GET  /vgo-...  o computador lê o último envio (404 se não houver ou se tiver mais de 12 h)
//   POST /vgo-...  repassa ao ntfy.sh (só as sugestões, que são raras)
// v38: sincronização dos leitos nos dois sentidos (celular <-> computador).
//   GET  /vgo-.../sync?v=X  devolve {v, txt} do estado atual, ou 204 se a versão X já é a atual
//   PUT  /vgo-.../sync      corpo {base, txt}: grava só se base == versão atual (senão 409 com o estado atual).
// A ponte nunca vê os dados: txt chega cifrado (AES-GCM) e quem junta as edições é o próprio app.
// A versão é "época:número"; a época muda se a caixa for apagada, então uma versão velha nunca bate por engano.
import { DurableObject } from 'cloudflare:workers';

const ORIGEM = 'https://laercioalf.github.io';
const VALIDADE = 12 * 3600e3;
const VALIDADE_SYNC = 30 * 24 * 3600e3; // estado sincronizado some após 30 dias sem uso
const MAX = 1.5e6; // bytes
const CORS = {
  'Access-Control-Allow-Origin': ORIGEM,
  'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Filename, Title, Tags, Content-Type',
  'Access-Control-Expose-Headers': 'X-Hora',
  'Access-Control-Max-Age': '86400'
};
let origem = ORIGEM; // em teste local (wrangler dev) a variável ORIGEM troca a origem aceita
const resp = (body, status = 200, extra = {}) =>
  new Response(body, { status, headers: { ...CORS, 'Access-Control-Allow-Origin': origem, 'Cache-Control': 'no-store', ...extra } });
const json = (obj, status = 200) => resp(JSON.stringify(obj), status, { 'Content-Type': 'application/json' });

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
  // Sincronização: o Durable Object atende um pedido por vez, então comparar e gravar aqui é atômico.
  async syncLer() {
    const { sv, st } = Object.fromEntries(await this.ctx.storage.get(['sv', 'st']));
    return { v: sv || '', txt: st || null };
  }
  async syncGravar(base, txt) {
    const atual = await this.syncLer();
    if (base !== atual.v) return { ok: false, ...atual };
    const [ep, n] = atual.v ? atual.v.split(':') : [crypto.randomUUID().slice(0, 8), '0'];
    const v = ep + ':' + (+n + 1);
    await this.ctx.storage.put({ sv: v, st: txt });
    await this.ctx.storage.setAlarm(Date.now() + VALIDADE_SYNC);
    return { ok: true, v };
  }
  async alarm() { await this.ctx.storage.deleteAll(); }
}

export default {
  async fetch(req, env) {
    origem = env.ORIGEM || ORIGEM;
    if (req.method === 'OPTIONS') return resp(null);
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/(vgo-[a-z0-9-]+)(\/sync)?$/);
    if (!m || req.headers.get('Origin') !== origem) return resp('nao permitido', 403);
    const topic = m[1];

    if (m[2]) {
      const sync = env.CAIXA.get(env.CAIXA.idFromName(topic + '/sync'));
      if (req.method === 'GET') {
        const d = await sync.syncLer();
        if (d.v === (url.searchParams.get('v') || '')) return resp(null, 204);
        return json(d);
      }
      if (req.method === 'PUT') {
        const raw = await req.text();
        if (!raw || raw.length > MAX) return resp('tamanho invalido', 413);
        let b; try { b = JSON.parse(raw); } catch (e) { return resp('formato', 400); }
        if (typeof b.txt !== 'string' || !b.txt.startsWith('VGO1.') || typeof b.base !== 'string') return resp('formato', 400);
        const r = await sync.syncGravar(b.base, b.txt);
        return r.ok ? json({ v: r.v }) : json({ v: r.v, txt: r.txt }, 409);
      }
      return resp('nao permitido', 405);
    }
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
