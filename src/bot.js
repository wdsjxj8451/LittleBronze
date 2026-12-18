import { QQBot } from '@tencent-connect/qqbot-nodejs';
import { UserError } from './config.js';
import { imageUrl, downloadImage } from './images.js';
import { chat } from './models.js';
import { ImageQueue } from './queue.js';
import { commandNames, help, syncPanels } from './panels.js';

export function createQQ(config) {
  return new QQBot({
    appId: config.appId,
    appSecret: config.appSecret,
    transport: 'websocket',
    intents: 1 << 25, // GROUP_AND_C2C
  });
}

async function withDeadline(request, ms) {
  let timer;
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('QQ timeout')), ms);
    });
    return await Promise.race([request, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function replies(bot, log) {
  return {
    async text(target, content) {
      try {
        await withDeadline(bot.sendText(target, content), 30000);
        return true;
      } catch {
        log('QQ 文字回复失败');
        return false;
      }
    },
    async image(target, buffer) {
      try {
        await withDeadline(bot.sendImage(target, { buffer }), 120000);
      } catch {
        log('QQ 图片回复失败');
        throw new UserError('图片已生成，QQ 发送失败或超时，请先确认是否收到。');
      }
    },
  };
}

function parseCommand(msg) {
  const group = msg.kind === 'group' && msg.rawEventType === 'GROUP_AT_MESSAGE_CREATE';
  const direct = msg.kind === 'c2c' && msg.rawEventType === 'C2C_MESSAGE_CREATE';
  if ((!group && !direct) || msg.author?.isBot || msg.raw?.author?.bot) return;
  const sender = msg.author?.id;
  const peer = group ? msg.groupOpenid : sender;
  const target = msg.replyTarget;
  if (!sender || !peer || !msg.messageId || target?.scope !== msg.kind ||
      target.targetId !== peer || target.msgId !== msg.messageId) return;

  let content = msg.content?.trim() || '';
  if (group) content = content.replace(/^(?:<@!?\d+>|@LittleBronze)\s*/i, '');
  const match = /^(\/\S*)(?:\s+([\s\S]*))?$/.exec(content);
  if (!match) return;
  const name = content === '/' ? '/help' : match[1].toLowerCase();
  if (!commandNames.has(name)) return;
  const owner = JSON.stringify([msg.kind, peer, sender]);
  return { command: name.slice(1), input: match[2]?.trim() || '', owner, sender, target };
}

function remember(map, key, value, capacity) {
  map.delete(key);
  map.set(key, value);
  if (map.size > capacity) map.delete(map.keys().next().value);
}

export function install(bot, config, log, fetch = globalThis.fetch) {
  const qq = replies(bot, log);
  const queue = new ImageQueue(config, fetch, qq);
  const histories = new Map();
  const busy = new Set();
  const seen = new Map();

  async function ask(owner, target, prompt, url) {
    if (!config.deepseekKey) throw new UserError('尚未配置 DeepSeek。');
    if (busy.has(owner)) throw new UserError('上一条提问还在处理中，请稍候。');
    if (busy.size >= 2) throw new UserError('聊天繁忙，请稍后再试。');
    busy.add(owner);
    try {
      const history = histories.get(owner) || [];
      const image = await downloadImage(url, config, fetch);
      const answer = await chat(config, fetch, history, prompt, image);
      if (await qq.text(target, answer)) {
        const messages = [
          ...history,
          { role: 'user', content: image ? '[已附图] ' + prompt : prompt },
          { role: 'assistant', content: answer },
        ];
        remember(histories, owner, messages.slice(-2 * config.rounds), 128);
      }
    } finally {
      busy.delete(owner);
    }
  }

  async function onMessage(_ctx, msg) {
    const parsed = parseCommand(msg);
    if (!parsed) return;
    const { command, input, owner, sender, target } = parsed;
    const eventKey = JSON.stringify([owner, msg.messageId]);
    if (seen.has(eventKey)) return;
    remember(seen, eventKey, true, 2048);

    try {
      if (input.length > 3000) throw new UserError('命令参数过长，请缩短到 3000 字以内。');
      switch (command) {
        case 'ping':
          return qq.text(target, 'Pong！LittleBronze 在线。');
        case 'help':
          return qq.text(target, help);
        case 'openid':
          return qq.text(target, '你的 OpenID 是 ' + sender);
        case 'tasks':
          return qq.text(target, queue.list(owner));
        case 'cancel':
          return qq.text(target, input ? queue.cancel(owner, input.toLowerCase()) : '用法 /cancel <ID>');
        case 'deepseek': {
          const url = imageUrl(msg, config.imageBytes);
          if (!input && !url) throw new UserError('用法 /deepseek <内容>，可附一张图片。');
          await ask(owner, target, input || '请描述这张图。', url);
          break;
        }
        case 'gptimage': {
          if (!input) throw new UserError('用法 /gptimage <提示词>，编辑时请附图。');
          if (!config.openaiKey) throw new UserError('尚未配置 OpenAI Images。');
          const url = imageUrl(msg, config.imageBytes);
          await queue.submit(owner, target, input, url);
          break;
        }
      }
    } catch (error) {
      if (!(error instanceof UserError)) log('命令处理失败');
      await qq.text(target, error instanceof UserError ? error.message : '处理失败，请稍后再试。');
    }
  }

  const panels = new AbortController();
  function onReady() {
    bot.off('ready', onReady);
    return syncPanels(bot.api, log, panels.signal);
  }

  bot.on('ready', onReady);
  bot.on('message', onMessage);
  return () => {
    panels.abort();
    bot.off('ready', onReady);
    bot.off('message', onMessage);
    queue.stop();
  };
}
