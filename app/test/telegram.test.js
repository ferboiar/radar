import test from 'node:test';
import assert from 'node:assert/strict';

const token = `12345678:${'a'.repeat(35)}`;
Object.assign(process.env, { CONFIG_DIR: '/no/existe', TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: '5' });
const telegram = await import('../src/telegram.js');
let asked = [];
const real = globalThis.fetch;
const answer = (map) => {
  asked = [];
  globalThis.fetch = async (url, o) => {
    const method = url.split('/').at(-1);
    asked.push([method, JSON.parse(o.body)]);
    const [status, body] = map[method] ?? [404, { ok: false, description: 'Not Found' }];
    return new Response(JSON.stringify(status === 200 ? { ok: true, result: body } : { ok: false, description: body }), { status });
  };
};
test.after(() => (globalThis.fetch = real));

test('comprueba el bot sin enviar ningún mensaje', async () => {
  answer({ getMe: [200, { username: 'mi_bot' }], getChat: [200, { id: 5, type: 'private', first_name: 'Ana' }], sendChatAction: [200, true] });
  assert.deepEqual(await telegram.check({ token, chat: '5', thread: 7 }), { ok: true, bot: '@mi_bot', chat: 'Ana' });
  assert.ok(asked.every(([m]) => m !== 'sendMessage'));
  assert.equal(asked.at(-1)[1].message_thread_id, 7);
});
test('cada mensaje empieza por el nombre de Radar', async () => {
  answer({ sendMessage: [200, {}] });
  await telegram.send('🟢 <b>Casa: vuelve</b>');
  assert.equal(asked.at(-1)[1].text, '<b>Radar</b>\n🟢 <b>Casa: vuelve</b>');
});
test('señala qué corregir', async () => {
  const me = { getMe: [200, { username: 'b' }] };
  answer({ getMe: [401, 'Unauthorized'] });
  await assert.rejects(telegram.check({ token, chat: '5' }), { field: 'token' });
  answer({ ...me, getChat: [400, 'Bad Request: chat not found'] });
  await assert.rejects(telegram.check({ token, chat: '5' }), { field: 'chat' });
  answer({ ...me, getChat: [200, { type: 'private', first_name: 'A' }], sendChatAction: [403, 'Forbidden: bot was blocked by the user'] });
  await assert.rejects(telegram.check({ token, chat: '5' }), { field: 'chat' });
});
test('encuentra los chats y sus temas, sin repetir', async () => {
  const group = { id: -1005, type: 'supergroup', title: 'Casa' };
  answer({ getMe: [200, { username: 'b' }], getUpdates: [200, [
    { message: { chat: { id: 5, type: 'private', first_name: 'Ana' } } }, { message: { chat: { id: 5, type: 'private', first_name: 'Ana' } } },
    { message: { chat: group, is_topic_message: true, message_thread_id: 9 } }, { edited_message: {} },
  ]] });
  const r = await telegram.chats(token);
  assert.deepEqual(r.chats, [{ id: '-1005', thread: 9, name: 'Casa', type: 'supergroup' }, { id: '5', thread: null, name: 'Ana', type: 'private' }]);
  answer({ getMe: [200, { username: 'b' }], getUpdates: [409, 'Conflict: terminated by other getUpdates request'] });
  await assert.rejects(telegram.chats(token), /Otro programa/);
});
test('los errores no enseñan el token', async () => {
  globalThis.fetch = async (url) => { throw new Error(`fallo en ${url}`); };
  await assert.rejects(telegram.check({ token, chat: '5' }), (e) => !e.message.includes('aaaa'));
});
