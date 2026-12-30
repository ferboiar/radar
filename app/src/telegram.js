// Avisos por Telegram. El token no sale nunca del servidor, tampoco en los errores.
import * as config from './config.js';

export const configured = () => !!(config.telegram().token && config.telegram().chat);

async function call(method, body = {}, { token } = config.telegram()) {
  if (!token) throw new Error('Aún no hay ningún bot configurado.');
  let r;
  try {
    r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10e3),
    });
  } catch {
    throw new Error('No hay conexión con Telegram.');
  }
  const j = await r.json().catch(() => ({}));
  if (j.ok) return j.result;
  const d = String(j.description ?? r.status);
  const known = [
    [/unauthorized|not found$/i, r.status === 401 || method === 'getMe' ? ['Telegram no reconoce ese token.', 'token'] : null], [/chat not found/i, ['Ese chat no existe, o el bot aún no puede verlo: escríbele primero o añádelo al grupo.', 'chat']],
    [/blocked by the user|can't initiate/i, ['El bot no puede escribirte: ábrelo en Telegram y pulsa Iniciar.', 'chat']], [/kicked|not a member|not enough rights/i, ['El bot no está en ese chat o no tiene permiso para escribir.', 'chat']],
    [/thread not found/i, ['Ese tema no existe en el grupo.', 'thread']],
  ].find(([re, v]) => v && re.test(d))?.[1];
  throw known ? new config.Invalid(...known) : new Error(`Telegram respondió: ${d}`);
}

export const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const target = (t) => ({ chat_id: t.chat, ...(t.thread && { message_thread_id: t.thread }) });
// Todos empiezan igual, para reconocerlos si el chat recibe mensajes de más programas.
export const TITLE = '<b>Radar</b>\n';
export const send = (html) => {
  const t = config.telegram();
  return call('sendMessage', { ...target(t), text: TITLE + html, parse_mode: 'HTML', disable_notification: !!t.quiet, link_preview_options: { is_disabled: true } }, t);
};

const nameOf = (c) => c.title ?? ([c.first_name, c.last_name].filter(Boolean).join(' ') || (c.username ? `@${c.username}` : String(c.id)));
// Comprueba bot, chat y permiso para escribir sin mandar ningún mensaje: solo enseña «escribiendo…».
export async function check(t) {
  const bot = await call('getMe', {}, t);
  const chat = await call('getChat', { chat_id: t.chat }, t);
  if (chat.type !== 'channel') await call('sendChatAction', { ...target(t), action: 'typing' }, t);
  return { ok: true, bot: `@${bot.username}`, chat: nameOf(chat) };
}
// Los chats que han escrito al bot hace poco, para no tener que buscar el número a mano.
export async function chats(token) {
  const bot = await call('getMe', {}, { token });
  let updates;
  try {
    updates = await call('getUpdates', { timeout: 0, allowed_updates: ['message', 'channel_post', 'my_chat_member'] }, { token });
  } catch (e) {
    if (/conflict/i.test(e.message)) throw new Error('Otro programa está usando este bot y se queda con los mensajes. Escribe el número del chat a mano.');
    throw e;
  }
  const found = new Map();
  for (const u of updates) {
    const m = u.message ?? u.channel_post ?? u.my_chat_member;
    if (!m?.chat) continue;
    const thread = m.is_topic_message ? m.message_thread_id : null;
    found.set(`${m.chat.id}/${thread ?? ''}`, { id: String(m.chat.id), thread, name: nameOf(m.chat), type: m.chat.type });
  }
  return { bot: `@${bot.username}`, chats: [...found.values()].reverse().slice(0, 10) };
}

let cache = { at: 0 };
export async function info() {
  if (!configured()) return { ok: false, none: true, error: 'Aún no hay ningún bot configurado.' };
  const t = config.telegram();
  const key = JSON.stringify(t);
  if (cache.key !== key || Date.now() - cache.at > 10 * 60e3) {
    try {
      const [bot, chat] = await Promise.all([call('getMe', {}, t), call('getChat', { chat_id: t.chat }, t)]);
      cache = { key, at: Date.now(), value: { ok: true, bot: `@${bot.username}`, chat: nameOf(chat) } };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }
  return cache.value;
}
