import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { dispatchEvent } from '@tencent-connect/qqbot-nodejs/protocol';
import { createQQ, install } from '../src/bot.js';
import { loadConfig } from '../src/config.js';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const picture = { content_type: 'image/png', url: 'https://multimedia.nt.qq.com.cn/download?sign=test' };
const imageResponse = () => Response.json({ data: [{ b64_json: png.toString('base64') }] });
const chatResponse = content => Response.json({ choices: [{ message: { content } }] });
const resultId = receipt => receipt.match(/[a-f0-9]{12}/)[0];

function setup(t, settings = {}) {
  const config = loadConfig({
    QQBOT_APP_ID: '123', QQBOT_APP_SECRET: randomUUID(),
    OPENAI_API_KEY: randomUUID(), DEEPSEEK_API_KEY: randomUUID(),
    ...settings,
  });
  const bot = createQQ(config);
  const calls = { qq: [], panels: [], models: [], downloads: [], logs: [] };
  const mock = {
    model: url => url.endsWith('/chat/completions') ? chatResponse('回答') : imageResponse(),
    download: () => new Response(png),
    qq: () => Response.json({ id: randomUUID() }),
  };

  // 拦截 SDK 在内的所有 HTTP，走真实的腾讯 SDK 上传、被动回复与事件归一化代码。
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === 'bots.qq.com') return Response.json({ access_token: randomUUID(), expires_in: 7200 });
    if (hostname === 'api.sgroup.qq.com') {
      if (pathname.startsWith('/v2/panels')) {
        const call = { pathname, method: init.method, scope: searchParams.get('scope'),
          body: init.body && JSON.parse(init.body) };
        calls.panels.push(call);
        return mock.panel(call);
      }
      const body = JSON.parse(init.body);
      calls.qq.push({ pathname, body });
      if (pathname.endsWith('/files')) return Response.json({ file_info: 'uploaded', ttl: 0 });
      return mock.qq(body);
    }
    if (init.method === 'POST') {
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
      const key = pathname.endsWith('/chat/completions') ? config.deepseekKey : config.openaiKey;
      const authorized = init.headers.Authorization === 'Bearer ' + key;
      calls.models.push({ url, body, signal: init.signal, authorized, redirect: init.redirect });
      return mock.model(url, body, init.signal);
    }
    calls.downloads.push({ url, init });
    return mock.download(init.signal);
  });
  const dispose = install(bot, config, event => calls.logs.push(event));
  let sequence = 0;
  async function send(content, { user = 'alice', group, type, ...extra } = {}) {
    const event = type ?? (group ? 'GROUP_AT_MESSAGE_CREATE' : 'C2C_MESSAGE_CREATE');
    const payload = {
      id: 'm' + ++sequence,
      author: group ? { member_openid: user } : { user_openid: user },
      group_openid: group, content, ...extra,
    };
    const { msg } = dispatchEvent(event, payload, config.appId);
    const before = calls.qq.length;
    await bot.handleInboundMessage(msg);
    await setImmediate();
    return calls.qq.slice(before).find(call => call.body.msg_id === payload.id)?.body.content;
  }
  return { calls, send, mock, config, dispose, ready: () => bot.emit('ready', {}) };
}

test('首次连接同步群聊和私聊七条指令，重连跳过，发送单独的斜杠显示帮助', async t => {
  const { ready, calls, mock, send } = setup(t);
  mock.panel = call => call.method === 'GET'
    ? Response.json({ records: [], is_end: true })
    : Response.json({ panel_id: randomUUID() });
  await ready();
  await ready();
  assert.deepEqual(calls.panels.map(c => [c.method, c.scope || c.body.scope]), [
    ['GET', 'c2c'], ['POST', 'c2c'], ['GET', 'group'], ['POST', 'group'],
  ]);
  const help = await send('/');
  for (const { body } of calls.panels.filter(c => c.method === 'POST')) {
    assert.equal(body.target_type, 'all');
    assert.deepEqual(body.panel.items.map(item => item.name),
      ['/ping', '/help', '/openid', '/deepseek', '/gptimage', '/tasks', '/cancel']);
    for (const item of body.panel.items) {
      assert.ok(help.includes(item.name));
      assert.equal(item.type, 'command');
      assert.ok(Buffer.byteLength(item.desc) <= 30);
    }
  }
  assert.equal(await send('<@!123> /', { group: 'room' }), help);
  assert.equal(await send('/', { group: 'room', type: 'GROUP_MESSAGE_CREATE' }), undefined);
  assert.equal(calls.models.length, 0);
});

test('仅更新本程序的旧面板，保留其他面板和用户范围', async t => {
  const { ready, calls, mock } = setup(t);
  mock.panel = call => {
    if (call.method === 'PUT') return Response.json({ version: 4 });
    const { scope } = call;
    const panel = { remark: scope === 'c2c' ? 'LittleBronze' : '自定义', items: [] };
    return Response.json({ records: [
      { scope, target_type: 'specific', panel_id: 'custom', panel },
      { scope, target_type: 'all', panel_id: 'previous', panel, version: 3 },
    ] });
  };
  await ready();
  assert.deepEqual(calls.panels.map(c => c.method), ['GET', 'PUT', 'GET']);
  assert.equal(calls.panels[1].pathname, '/v2/panels/previous');
  assert.equal(calls.panels[1].body.panel.version, 3);
  assert.equal(calls.panels[1].body.panel.items.length, 7);
});

test('面板注册失败仍可手动发指令，日志仅包含错误码', async t => {
  const { ready, mock, calls, send, config } = setup(t);
  mock.panel = () => Response.json({ code: 40030018, message: config.appSecret }, { status: 403 });
  await ready();
  assert.deepEqual(calls.logs, ['私聊指令面板同步失败，错误码 40030018', '群聊指令面板同步失败，错误码 40030018']);
  assert.match(await send('/ping'), /在线/);
});

test('群 @ 及私聊命令，忽略全群、机器人、非命令和重复投递', async t => {
  const { calls, send } = setup(t);
  const group = { group: 'room' };
  await send('<@!123> /ping', { ...group, type: 'GROUP_MESSAGE_CREATE' });
  await send('/ping', { ...group, author: { member_openid: 'x', bot: true } });
  await send('可以 /ping 吗');
  await send('/pingpong');
  await send('/unknown');
  assert.equal(calls.qq.length, 0);
  assert.match(await send(' <@!123> /ping', group), /LittleBronze 在线/);
  assert.equal(calls.qq[0].pathname, '/v2/groups/room/messages');
  assert.match(await send('@LittleBronze /help', group), /@LittleBronze/);
  assert.match(await send('/help'), /\/deepseek.*\n\/gptimage/);
  assert.match(await send('/openid', group), /alice$/);
  assert.match(await send('/openid', { user: 'bob' }), /bob$/);
  await send('/gptimage 一盏灯', { id: 'dup' });
  await send('/gptimage 一盏灯', { id: 'dup' });
  assert.equal(calls.models.length, 1);
});

test('DeepSeek 按群、用户、私聊隔离，只带最近完整轮次与文本', async t => {
  const { send, calls } = setup(t, { CONTEXT_ROUNDS: '1', DEEPSEEK_MODEL: 'custom-chat' });
  const group = { group: 'a' };
  assert.equal(await send('/deepseek 看图', { ...group, attachments: [picture] }), '回答');
  const first = calls.models[0];
  assert.equal(first.url, 'https://api.deepseek.com/chat/completions');
  assert.deepEqual(first.body.thinking, { type: 'disabled' });
  assert.equal(first.body.model, 'custom-chat');
  assert.deepEqual(first.body.messages[0].content, [
    { type: 'text', text: '看图' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,' + png.toString('base64') } },
  ]);
  await send('/deepseek 隔离一', { ...group, user: 'bob' });
  await send('/deepseek 隔离二', { group: 'b' });
  await send('/deepseek 隔离三');
  for (const call of calls.models.slice(1)) assert.equal(call.body.messages.length, 1);
  await send('/deepseek 第二轮', group);
  assert.equal(calls.models.at(-1).body.messages[0].content, '[已附图] 看图');
  await send('/deepseek 第三轮', group);
  assert.deepEqual(calls.models.at(-1).body.messages, [
    { role: 'user', content: '第二轮' },
    { role: 'assistant', content: '回答' },
    { role: 'user', content: '第三轮' },
  ]);
});

test('自建聊天和图片接口分别使用各自的前缀、密钥和模型', async t => {
  const { send, calls } = setup(t, {
    DEEPSEEK_BASE_URL: ' https://chat.example.org/proxy/v1/ ',
    OPENAI_BASE_URL: 'http://127.0.0.1:3000/v1//',
    DEEPSEEK_MODEL: 'local-deepseek',
  });
  assert.equal(await send('/deepseek 看图', { attachments: [picture] }), '回答');
  await send('/gptimage 画图');
  await send('/gptimage 修改', { attachments: [picture] });
  assert.deepEqual(calls.models.map(call => call.url), [
    'https://chat.example.org/proxy/v1/chat/completions',
    'http://127.0.0.1:3000/v1/images/generations',
    'http://127.0.0.1:3000/v1/images/edits',
  ]);
  assert.ok(calls.models.every(call => call.authorized && call.redirect === 'error'));
  const [chat, generation, edit] = calls.models;
  assert.equal(chat.body.model, 'local-deepseek');
  assert.equal(chat.body.thinking, undefined);
  assert.equal(chat.body.messages[0].content[1].type, 'image_url');
  assert.equal(generation.body.model, 'gpt-image-2.6-flare');
  assert.equal(edit.body.get('model'), generation.body.model);
  assert.equal(calls.qq.filter(call => call.body.msg_type === 7).length, 2);
});

test('自建服务允许共用地址，失败后只请求配置的服务', async t => {
  const base = 'https://gateway.example.org/v1';
  const { send, calls, mock } = setup(t, {
    DEEPSEEK_BASE_URL: base, OPENAI_BASE_URL: base, OPENAI_IMAGE_MODEL: 'image-alias',
  });
  mock.model = () => new Response(null, { status: 502 });
  await send('/deepseek 问题');
  await send('/gptimage 灯');
  assert.deepEqual(calls.models.map(call => call.url), [
    base + '/chat/completions', base + '/images/generations',
  ]);
  assert.equal(calls.models[1].body.model, 'image-alias');
});

test('基础地址校验报错只提示字段名，空值使用默认地址', () => {
  const env = { QQBOT_APP_ID: '123', QQBOT_APP_SECRET: randomUUID() };
  const config = loadConfig({ ...env, DEEPSEEK_BASE_URL: ' ', OPENAI_BASE_URL: '' });
  assert.equal(config.deepseekBaseUrl, 'https://api.deepseek.com');
  assert.equal(config.openaiBaseUrl, 'https://api.openai.com/v1');
  for (const field of ['DEEPSEEK_BASE_URL', 'OPENAI_BASE_URL']) {
    for (const value of ['file:///tmp', '/v1', 'https://u:p@example.org', 'https://example.org/?key=x', 'http://localhost/#x']) {
      assert.throws(() => loadConfig({ ...env, [field]: value }),
        error => error.message.includes(field) && !error.message.includes(value));
    }
  }
});

test('生图和编辑分流，SDK 直接上传字节，回到原群或私聊的原消息', async t => {
  const { send, calls } = setup(t, { OPENAI_IMAGE_MODEL: 'custom-image' });
  await send('/gptimage 灯', { group: 'room' });
  await send('/gptimage 改色', { attachments: [picture] });
  const [generated, edited] = calls.models;
  assert.equal(generated.url, 'https://api.openai.com/v1/images/generations');
  assert.deepEqual(generated.body, { model: 'custom-image', n: 1, prompt: '灯', output_format: 'jpeg' });
  assert.equal(edited.url, 'https://api.openai.com/v1/images/edits');
  assert.equal(edited.body.get('prompt'), '改色');
  assert.equal(edited.body.get('n'), '1');
  assert.equal(edited.body.get('model'), 'custom-image');
  assert.deepEqual(Buffer.from(await edited.body.get('image').arrayBuffer()), png);
  for (const [i, peer] of ['groups/room', 'users/alice'].entries()) {
    const [ack, upload, reply] = calls.qq.slice(i * 3);
    assert.equal(upload.pathname, '/v2/' + peer + '/files');
    assert.deepEqual(upload.body, { file_type: 1, srv_send_msg: false, file_data: png.toString('base64') });
    assert.equal(reply.pathname, '/v2/' + peer + '/messages');
    assert.equal(reply.body.msg_id, 'm' + (i + 1));
    assert.equal(ack.body.msg_id, reply.body.msg_id);
    assert.equal(reply.body.msg_type, 7);
    assert.equal(reply.body.media.file_info, 'uploaded');
  }
});

test('引用必须带匹配的原图，当前附件优先，失败时禁止降级到文生图', async t => {
  const { send, calls, mock } = setup(t);
  const quote = {
    message_type: 103, message_scene: { ext: ['ref_msg_idx=orig'] },
    msg_elements: [{ msg_idx: 'orig', attachments: [picture] }],
  };
  await send('/gptimage 换色', quote);
  assert.match(calls.models[0].url, /edits$/);
  const direct = { ...picture, url: 'https://gchat.qpic.cn/new' };
  await send('/gptimage 换色', { ...quote, attachments: [direct] });
  assert.equal(calls.downloads[1].url, direct.url);
  for (const options of [
    { ...quote, msg_elements: [] },
    { ...quote, message_scene: { ext: ['ref_msg_idx=other'] } },
    { message_reference: { message_id: 'x' } },
    { attachments: [{ ...picture, url: 'https://gchat.qpic.cn.example.org/x' }] },
    { attachments: [{ ...picture, url: 'https://127.0.0.1/' }] },
    { attachments: [{ ...picture, url: 'http://gchat.qpic.cn/x' }] },
  ]) assert.match(await send('/gptimage 换色', options), /重新附图/);
  assert.equal(calls.downloads.length, 2);
  mock.download = () => Response.redirect('https://example.org/');
  await send('/gptimage 换色', quote);
  assert.equal(calls.downloads.at(-1).init.redirect, 'error');
  assert.match(calls.qq.at(-1).body.content, /重新附图/);
  assert.equal(calls.models.length, 2);
});

test('全局只运行一项，排队有界，任务权限与取消生效范围', async t => {
  const { send, calls, mock } = setup(t, { IMAGE_QUEUE_LIMIT: '1' });
  const pending = Promise.withResolvers();
  mock.model = () => pending.promise;
  const group = { group: 'room' };
  const other = { ...group, user: 'bob' };
  const first = resultId(await send('/gptimage 第一张', group));
  const second = resultId(await send('/gptimage 第二张', other));
  assert.match(await send('/gptimage 超出'), /已满/);
  const tasks = await send('/tasks', group);
  assert.ok(tasks.includes(first) && !tasks.includes(second));
  assert.ok(!(await send('/tasks')).includes(first));
  assert.match(await send('/cancel ' + first, other), /未找到/);
  assert.match(await send('/cancel ' + second, group), /未找到/);
  assert.match(await send('/cancel ' + second, other), /已取消排队/);
  await send('/gptimage 第三张');
  assert.match(await send('/cancel ' + first, group), /不保证停止生成或退费/);
  assert.equal(calls.models.length, 1);
  mock.model = imageResponse;
  pending.resolve(imageResponse());
  await setImmediate();
  assert.deepEqual(calls.models.map(call => call.body.prompt), ['第一张', '第三张']);
  assert.deepEqual(calls.qq.filter(c => c.body.msg_type === 7).map(c => c.pathname),
    ['/v2/users/alice/messages']);
  assert.match(await send('/tasks'), /没有/);
});

test('下载时取消中止传输，未产生模型调用', async t => {
  const { send, calls, mock } = setup(t);
  mock.download = signal => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  const id = resultId(await send('/gptimage 编辑', { attachments: [picture] }));
  assert.match(await send('/cancel ' + id), /尚未提交/);
  assert.ok(calls.downloads[0].init.signal.aborted);
  assert.equal(calls.models.length, 0);
  assert.match(await send('/tasks'), /没有/);
});

test('附件元数据、分块超限、伪图和超时均在模型请求前拒绝', async t => {
  const { send, calls, mock, config } = setup(t, { MAX_IMAGE_MB: '1' });
  const ask = () => send('/deepseek 看看', { attachments: [picture] });
  const large = { ...picture, size: config.imageBytes + 1 };
  assert.match(await send('/deepseek 看看', { attachments: [large] }), /过大/);
  assert.equal(calls.downloads.length, 0);
  mock.download = () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(png);
      controller.enqueue(new Uint8Array(config.imageBytes));
      controller.close();
    },
  }));
  assert.match(await ask(), /过大/);
  mock.download = () => new Response('fake');
  assert.match(await ask(), /格式无效/);
  config.downloadMs = 10;
  mock.download = signal => new Promise((_, reject) => {
    const timer = setTimeout(reject, 500);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
  assert.match(await ask(), /超时/);
  assert.equal(calls.models.length, 0);
});

test('模型和 QQ 异常不会泄露凭据，任务失败后释放席位', async t => {
  const { send, calls, mock, config } = setup(t);
  mock.model = () => new Response(config.deepseekKey, { status: 403 });
  assert.match(await send('/deepseek 失败'), /模型请求失败/);
  await send('/gptimage 失败');
  assert.match(calls.qq.at(-1).body.content, /模型请求失败/);
  mock.model = imageResponse;
  mock.qq = body => {
    if (body.msg_type === 7) throw new Error(config.appSecret);
    return Response.json({ id: randomUUID() });
  };
  await send('/gptimage 回图');
  assert.match(calls.qq.at(-1).body.content, /QQ 发送失败/);
  assert.match(await send('/tasks'), /没有/);
  const output = JSON.stringify([calls.qq, calls.logs]);
  assert.ok(!output.includes(config.deepseekKey) && !output.includes(config.appSecret));
});

test('缺少模型密钥时基础命令可用，配置越界或缺少 QQ 凭据时拒绝启动', async t => {
  assert.throws(() => loadConfig({}), /QQBOT_APP_ID/);
  const { send, calls } = setup(t, { DEEPSEEK_API_KEY: '', OPENAI_API_KEY: '' });
  assert.match(await send('/ping'), /在线/);
  assert.match(await send('/deepseek 你好'), /尚未配置/);
  assert.match(await send('/gptimage 灯'), /尚未配置/);
  assert.equal(calls.models.length, 0);
  assert.throws(() => loadConfig({
    QQBOT_APP_ID: '1', QQBOT_APP_SECRET: randomUUID(), IMAGE_QUEUE_LIMIT: '100000',
  }), /IMAGE_QUEUE_LIMIT/);
});

test('回执失败时跳过该请求，停止时清除排队任务与迟到结果', async t => {
  const { send, calls, mock, dispose } = setup(t, { IMAGE_QUEUE_LIMIT: '1' });
  const pending = Promise.withResolvers();
  mock.model = () => pending.promise;
  await send('/gptimage 运行中');
  const accept = mock.qq;
  mock.qq = () => Response.json({}, { status: 403 });
  await send('/gptimage 回执失败');
  mock.qq = accept;
  assert.match(await send('/gptimage 等待'), /已受理/);
  dispose();
  pending.resolve(imageResponse());
  await setImmediate();
  assert.equal(calls.models.length, 1);
  assert.equal(calls.qq.filter(c => c.pathname.endsWith('/files')).length, 0);
  assert.equal(await send('/ping'), undefined);
});

test('模型超时中断，失败回答不进入历史，超限输出不上传', async t => {
  const { send, mock, calls, config } = setup(t);
  config.chatMs = 10;
  mock.model = (_url, _body, signal) => new Promise((_, reject) => {
    const timer = setTimeout(reject, 500);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
  assert.match(await send('/deepseek 测试'), /超时/);
  assert.ok(calls.models[0].signal.aborted);
  mock.model = () => chatResponse('恢复');
  assert.equal(await send('/deepseek 再试'), '恢复');
  assert.equal(calls.models[1].body.messages.length, 1);
  mock.model = imageResponse;
  config.imageBytes = 16;
  await send('/gptimage 输出过大');
  assert.match(calls.qq.at(-1).body.content, /过大/);
  assert.equal(calls.qq.filter(c => c.pathname.endsWith('/files')).length, 0);
});
