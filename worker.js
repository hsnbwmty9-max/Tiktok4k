// Cloudflare Worker - اشتراك شهري بنجوم تلجرام
// المتغيرات: BOT_TOKEN و WEBHOOK_SECRET (كـ Secret) ، ومساحة KV باسم SUBS
const PRICE = 100;                 // السعر بالنجوم، غيّره
const ORIGIN = 'https://hsnbwmty9-max.github.io';

const api = async (env, method, body) => {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return r.json();
};

const hmac = async (key, data) => {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data)));
};

// يتأكد أن المستخدم قادم فعلاً من تلجرام
async function getUser(env, initData) {
  const p = new URLSearchParams(initData);
  const hash = p.get('hash');
  p.delete('hash');
  const check = [...p].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = await hmac(new TextEncoder().encode('WebAppData'), env.BOT_TOKEN);
  const sign = [...await hmac(secret, check)].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (sign !== hash || Date.now() / 1000 - Number(p.get('auth_date')) > 86400) return null;
  return JSON.parse(p.get('user') || 'null');
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = { 'access-control-allow-origin': ORIGIN, 'access-control-allow-headers': 'content-type' };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'POST') return new Response('ok');

    if (url.pathname === '/webhook') {
      if (req.headers.get('x-telegram-bot-api-secret-token') !== env.WEBHOOK_SECRET) return new Response('no', { status: 401 });
      const u = await req.json();
      const q = u.pre_checkout_query;
      if (q) {
        const ok = q.currency === 'XTR' && q.total_amount === PRICE && q.invoice_payload === `sub:${q.from.id}`;
        await api(env, 'answerPreCheckoutQuery', { pre_checkout_query_id: q.id, ok, ...(ok ? {} : { error_message: 'أعد المحاولة من التطبيق' }) });
      }
      const m = u.message;
      if (m?.successful_payment) {
        const pay = m.successful_payment;
        const until = pay.subscription_expiration_date || Math.floor(Date.now() / 1000) + 2592000;
        await env.SUBS.put(`sub:${m.from.id}`, String(until));
      }
      if (m?.refunded_payment) await env.SUBS.delete(`sub:${m.chat.id}`);
      if (m?.text === '/paysupport') await api(env, 'sendMessage', { chat_id: m.chat.id, text: 'لمشاكل الدفع راسلنا هنا واكتب تفاصيل المشكلة.' });
      return new Response('ok');
    }

    const { initData } = await req.json().catch(() => ({}));
    const user = await getUser(env, initData || '');
    if (!user) return new Response('unauthorized', { status: 401, headers: cors });

    if (url.pathname === '/status') {
      const until = Number(await env.SUBS.get(`sub:${user.id}`)) || 0;
      return Response.json({ paid: until > Date.now() / 1000 }, { headers: cors });
    }
    if (url.pathname === '/invoice') {
      const r = await api(env, 'createInvoiceLink', {
        title: 'اشتراك شهري', description: 'تجهيز فيديوهات 60fps لمدة شهر',
        payload: `sub:${user.id}`, currency: 'XTR',
        prices: [{ label: 'شهر', amount: PRICE }], subscription_period: 2592000,
      });
      return Response.json({ link: r.result || null }, { headers: cors });
    }
    return new Response('not found', { status: 404, headers: cors });
  },
};
