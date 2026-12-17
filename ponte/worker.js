// Ponte Prescrição GO -> ntfy.sh (o ntfy recusa envio direto de sites desde 16/12/2026).
// Publicada pela Cloudflare a partir da branch main (wrangler.jsonc na raiz).
const ORIGEM = 'https://laercioalf.github.io';
const CORS = {
  'Access-Control-Allow-Origin': ORIGEM,
  'Access-Control-Allow-Methods': 'PUT, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Filename, Title, Tags, Content-Type',
  'Access-Control-Max-Age': '86400'
};
export default {
  async fetch(req) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const topic = new URL(req.url).pathname.slice(1);
    if (!/^vgo-[a-z0-9-]+$/.test(topic) || !['PUT', 'POST'].includes(req.method) || req.headers.get('Origin') !== ORIGEM)
      return new Response('nao permitido', { status: 403, headers: CORS });
    const h = {};
    for (const k of ['Filename', 'Title', 'Tags']) { const v = req.headers.get(k); if (v) h[k] = v; }
    const r = await fetch('https://ntfy.sh/' + topic, { method: req.method, headers: h, body: await req.arrayBuffer() });
    return new Response(await r.text(), { status: r.status, headers: CORS });
  }
};
