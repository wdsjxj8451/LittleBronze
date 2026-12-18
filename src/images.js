import { UserError } from './config.js';
import { readLimited } from './http.js';

const mediaHosts = new Set([
  'multimedia.nt.qq.com.cn',
  'multimedia.nt.qq.com',
  'gchat.qpic.cn',
  'c2cpicdw.qpic.cn',
]);

const reattach = '无法安全读取原图，请在当前消息中重新附图。';

function quotedAttachments(msg) {
  const element = msg.msgElements?.[0];
  const isReply = msg.msgType === 103 || msg.refMsgIdx || msg.raw?.message_reference ||
    msg.raw?.referenced_message || element?.attachments?.length;
  if (!isReply) return null;

  // SDK 会用 msg_elements 中的索引覆盖 refMsgIdx，另外核对原始引用标记。
  const ext = msg.messageScene?.ext ?? [];
  const conflict = ext.some(entry => typeof entry === 'string' &&
    entry.startsWith('ref_msg_idx=') && entry.slice('ref_msg_idx='.length) !== msg.refMsgIdx);
  if (typeof msg.refMsgIdx !== 'string' || !msg.refMsgIdx || conflict ||
      element?.msg_idx !== msg.refMsgIdx || !element.attachments?.length) {
    throw new UserError(reattach);
  }
  return element.attachments;
}

export function imageUrl(msg, limit) {
  const attachments = msg.attachments?.length ? msg.attachments : quotedAttachments(msg);
  if (!attachments) return null;
  if (attachments.length !== 1) throw new UserError('请一次只附一张图片。');
  const file = attachments[0];
  if (!/^image(?:\/(?:png|jpe?g|webp))?$/i.test(file?.content_type)) {
    throw new UserError('请重新附图，支持 PNG、JPEG 和 WebP。');
  }
  if (file.size > limit) throw new UserError('图片过大，请压缩后重新附图。');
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

export async function downloadImage(url, config, fetch, cancelSignal) {
  if (!url) return null;
  const timeout = AbortSignal.timeout(config.downloadMs);
  const signal = cancelSignal ? AbortSignal.any([timeout, cancelSignal]) : timeout;
  try {
    const response = await fetch(url, { signal, redirect: 'error' });
    const bytes = await readLimited(response, config.imageBytes, '图片过大，请压缩后重新附图。');
    const type = imageType(bytes);
    if (!type) throw new UserError('图片格式无效，请重新附图。');
    return { type, bytes };
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError(timeout.aborted ? '下载图片超时，请重新附图。' : reattach);
  }
}
