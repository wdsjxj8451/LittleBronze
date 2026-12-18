import { QQBot } from '@tencent-connect/qqbot-nodejs';
import { UserError } from './config.js';
import { imageUrl, imageUrls, downloadImage, textOrImage } from './images.js';
import { chat } from './models.js';
import { ImageQueue } from './queue.js';
import { commandNames, help, syncPanels } from './panels.js';
import { checkFacts, reverseSearch } from './research.js';
import { inspectCredentials } from './provenance.js';
import { stickerZip } from './stickers.js';

const mirrorDirections = new Map([
  ['左', 'left'], ['右', 'right'], ['上', 'top'], ['下', 'bottom'],
  ['left', 'left'], ['right', 'right'], ['top', 'top'], ['bottom', 'bottom'],
]);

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
    api: bot.api,
    async text(target, content) {
      try {
        return await withDeadline(bot.sendText(target, content), 30000);
      } catch {
        log('QQ 文字回复失败');
        return false;
      }
    },
    async file(target, { buffer, fileName }) {
      try {
        await withDeadline(bot.sendFile(target, { buffer }, { fileName }), 120000);
      } catch {
        log('QQ 文件回复失败');
        throw new UserError('QQ 文件发送失败或超时，请检查文件权限。');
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
  const stories = new Map();
  const busy = new Set();
  const seen = new Map();
  let mediaBusy = false;

  async function writeStory({ owner, target, input }, msg) {
    const previous = stories.get(owner);
    const quoted = msg.refMsgIdx || msg.raw?.message_reference?.message_id;
    const continuation = input.startsWith('续写') || Boolean(quoted) || !input;
    if (continuation && !previous) throw new UserError('请先用 /write <题材> 创作小说。');
    if (quoted && !previous.ids.includes(quoted)) throw new UserError('请引用自己最新一段小说，或用 /write 续写。');
    if (continuation && previous.text.length >= 30000) {
      throw new UserError('小说已达长度上限，请先 /export 导出。');
    }
    const history = [{ role: 'system', content: '用中文创作小说。每次写一个完整段落，控制在 800 字以内。只输出小说正文。' }];
    if (continuation) {
      history.push({ role: 'user', content: previous.topic },
        { role: 'assistant', content: previous.text.slice(-6000) });
    }
    const part = await chat(config, fetch, history, continuation ? '接着上文写下去。' + input : input);
    const sent = await qq.text(target, part);
    if (sent) {
      remember(stories, owner, {
        ids: [sent.id, sent.ext_info?.ref_idx].filter(Boolean),
        topic: continuation ? previous.topic : input,
        text: continuation ? previous.text + '\n\n' + part : part,
      }, 32);
    }
  }

  async function ask(parsed, msg) {
    const { owner, target, command, input } = parsed;
    if (!config.deepseekKey) throw new UserError('尚未配置 DeepSeek。');
    if (command === 'true' && !config.tavilyKey) throw new UserError('请先配置 TAVILY_API_KEY。');
    if (busy.has(owner)) throw new UserError('上一条提问还在处理中，请稍候。');
    if (busy.size >= 2) throw new UserError('聊天繁忙，请稍后再试。');
    busy.add(owner);
    try {
      if (command === 'write') {
        await writeStory(parsed, msg);
        return;
      }
      const { text, url } = command === 'deepseek'
        ? { text: input, url: imageUrl(msg, config.imageBytes) }
        : textOrImage(msg, input, config.imageBytes);
      if (!text && !url) throw new UserError('用法 /' + command + ' <内容>，可附一张图片。');
      const image = await downloadImage(url, config, fetch, { api: bot.api });
      if (command === 'true') {
        await qq.text(target, await checkFacts(config, fetch, text, image));
        return;
      }
      if (command === 'xdjx') {
        const system = { role: 'system', content: '简明解释图片或文字的笑点、双关和背景。看不懂时说明缺少什么线索。' };
        await qq.text(target, await chat(config, fetch, [system], text || '解释这张图的笑点。', image));
        return;
      }
      const prompt = text || '请描述这张图。';
      const history = histories.get(owner) || [];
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

  async function media({ command, target, input, owner }, msg) {
    if (mediaBusy) throw new UserError('图片或文件处理中，请稍后再试。');
    mediaBusy = true;
    try {
      if (command === 'export') {
        const story = stories.get(owner);
        if (!story) throw new UserError('当前会话没有你的小说，请先用 /write 创作。');
        await qq.file(target, { buffer: Buffer.from(story.text), fileName: 'LittleBronze.txt' });
        return;
      }
      if (command === 'sticker') {
        await qq.file(target, await stickerZip(config, fetch, input));
        return;
      }
      const direction = mirrorDirections.get(input.toLowerCase());
      if (command === 'mirror' && !direction) throw new UserError('用法 /mirror 左、右、上或下，并附图。');
      const allowGif = command === 'mirror';
      const url = imageUrl(msg, config.imageBytes, allowGif);
      if (!url) throw new UserError('请附图或引用一张图片。');
      if (command === 'search' && !config.visionKey) throw new UserError('请先配置 GOOGLE_VISION_API_KEY。');
      const image = await downloadImage(url, config, fetch, { allowGif, api: bot.api });
      if (command === 'mirror') {
        const { mirror } = await import('./mirror.js');
        await qq.image(target, await mirror(image, direction, config.imageBytes));
      } else if (command === 'search') {
        await qq.text(target, await reverseSearch(config, fetch, image));
      } else {
        await qq.text(target, await inspectCredentials(image));
      }
    } finally {
      mediaBusy = false;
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
        case 'deepseek':
        case 'xdjx':
        case 'true':
        case 'write':
          await ask(parsed, msg);
          break;
        case 'export':
        case 'mirror':
        case 'synth':
        case 'sticker':
        case 'search':
          await media(parsed, msg);
          break;
        case 'img2img':
        case 'gptimage': {
          if (!input) throw new UserError('用法 /' + command + ' <提示词>，编辑时请附图。');
          if (!config.openaiKey) throw new UserError('尚未配置 OpenAI Images。');
          const urls = imageUrls(msg, config.imageBytes, 3, true);
          if (command === 'img2img' && !urls.length) throw new UserError('图生图请附参考图或引用原图。');
          await queue.submit(owner, target, input, urls);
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
