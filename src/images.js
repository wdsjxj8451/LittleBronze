import { UserError } from './config.js';
import { readLimited } from './http.js';

const mediaHosts = new Set([
  'multimedia.nt.qq.com.cn',
  'multimedia.nt.qq.com',
  'gchat.qpic.cn',
  'c2cpicdw.qpic.cn',
  'qqbot.ugcimg.cn',
  'gchatpicpic.qpic.cn',
]);

const reattach = '无法安全读取原图，请在当前消息中重新附图。';

function quotedElement(msg) {
  const element = msg.msgElements?.[0];
  const isReply = msg.msgType === 103 || msg.refMsgIdx || msg.raw?.message_reference ||
    msg.raw?.referenced_message || element?.attachments?.length;
  if (!isReply) return null;

  // SDK 会用 msg_elements 中的索引覆盖 refMsgIdx，另外核对原始引用标记。
  const ext = msg.messageScene?.ext ?? [];
  const conflict = ext.some(entry => typeof entry === 'string' &&
    entry.startsWith('ref_msg_idx=') && entry.slice('ref_msg_idx='.length) !== msg.refMsgIdx);
  if (typeof msg.refMsgIdx !== 'string' || !msg.refMsgIdx || conflict ||
      element?.msg_idx !== msg.refMsgIdx) {
    throw new UserError(reattach);
  }
  return element;
}

export function textOrImage(msg, input, limit) {
  if (!msg.attachments?.length) {
    const quoted = quotedElement(msg);
    if (quoted && !quoted.attachments?.length && typeof quoted.content === 'string' && quoted.content.trim()) {
      return { text: [input, quoted.content.trim()].filter(Boolean).join('\n').slice(0, 3000) };
    }
  }
  return { text: input, url: imageUrl(msg, limit) };
}

export function imageUrls(msg, limit, maximum = 1, allowGif = false) {
  let files = msg.attachments;
  if (!files?.length) {
    const quoted = quotedElement(msg);
    if (!quoted) return [];
    files = quoted.attachments;
    if (!files?.length) throw new UserError(reattach);
  }
  if (files.length > maximum) throw new UserError('请一次最多附 ' + maximum + ' 张图片。');
  const total = files.reduce((sum, file) => sum + Number(file?.size || 0), 0);
  if (total > limit) {
    throw new UserError('图片过大，请压缩后重新附图。');
  }
  return files.map(file => attachmentUrl(file, allowGif));
}

export function imageUrl(msg, limit, allowGif = false) {
  return imageUrls(msg, limit, 1, allowGif)[0];
}

function attachmentUrl(file, allowGif) {
  if (!/^image(?:\/(?:png|jpe?g|webp))?$/i.test(file?.content_type) &&
      !(allowGif && /^image\/gif$/i.test(file?.content_type))) {
    throw new UserError(allowGif ? '请重新附图，支持 PNG、JPEG、WebP 和 GIF。' : '请重新附图，支持 PNG、JPEG 和 WebP。');
  }
  if (typeof file.url !== 'string' || file.url.length > 8192) throw new UserError(reattach);
  const url = URL.parse(file.url.startsWith('//') ? 'https:' + file.url : file.url);
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password ||
      !mediaHosts.has(url.hostname)) {
    throw new UserError(reattach);
  }
  return url.href;
}

export function imageType(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

export async function firstGifFrame(bytes) {
  const { default: sharp } = await import('sharp');
  try {
    const png = await sharp(bytes, { page: 0, pages: 1, limitInputPixels: 8_000_000, failOn: 'error' })
      .png().timeout({ seconds: 10 }).toBuffer();
    return { type: 'image/png', bytes: png };
  } catch {
    throw new UserError('无法读取 GIF 首帧，请换一张图或发送静态截图。');
  }
}

export async function downloadImage(url, config, fetch, { signal: cancelSignal, allowGif = false, api } = {}) {
  if (!url) return null;
  const timeout = AbortSignal.timeout(config.downloadMs);
  const signal = cancelSignal ? AbortSignal.any([timeout, cancelSignal]) : timeout;
  try {
    let response = await fetch(url, { signal, redirect: 'error' });
    // 仅对 QQ 媒体下载端点的鉴权失败补发机器人令牌，禁止跨域跳转。
    const endpoint = new URL(url);
    if (api && [401, 403].includes(response.status) &&
        endpoint.origin === 'https://multimedia.nt.qq.com.cn' && endpoint.pathname === '/download') {
      await response.body?.cancel();
      const token = await api.getToken();
      response = await fetch(url, { signal, redirect: 'error', headers: { Authorization: 'QQBot ' + token } });
    }
    const bytes = await readLimited(response, config.imageBytes, '图片过大，请压缩后重新附图。');
    const gif = allowGif && /^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6));
    const type = gif ? 'image/gif' : imageType(bytes);
    if (!type) throw new UserError('图片格式无效，请重新附图。');
    return { type, bytes };
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError(timeout.aborted ? '下载图片超时，请重新附图。' : reattach);
  }
}
