import { zipSync } from 'fflate';
import { UserError } from './config.js';
import { readLimited } from './http.js';

export async function stickerZip(config, fetch, input) {
  const match = /^(?:https:\/\/t\.me\/(?:addstickers|addemoji)\/)?([a-z0-9_]{1,64})\/?$/i.exec(input);
  if (!match) throw new UserError('用法 /sticker https://t.me/addstickers/包名');
  if (!config.telegramToken) throw new UserError('请先配置 TELEGRAM_BOT_TOKEN。');
  const name = match[1];
  const base = 'https://api.telegram.org/';
  const bot = 'bot' + config.telegramToken + '/';
  const signal = AbortSignal.timeout(90000);

  async function get(path, limit) {
    const response = await fetch(base + path, {
      redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(config.downloadMs)]),
    });
    return readLimited(response, limit, '贴纸包太大，请换一个小包。');
  }

  async function telegram(path) {
    const data = JSON.parse((await get(bot + path, 512 * 1024)).toString());
    if (!data.ok) throw new Error();
    return data.result;
  }

  try {
    const { stickers } = await telegram('getStickerSet?name=' + name);
    if (!stickers?.length) throw new UserError('贴纸包为空。');
    if (stickers.length > 120) throw new UserError('每包最多支持 120 张贴纸。');
    const files = {};
    let remaining = 8 * 1024 * 1024;
    for (const [index, sticker] of stickers.entries()) {
      if (sticker.file_size > remaining) throw new UserError('贴纸包超过 8 MiB。');
      const file = await telegram('getFile?file_id=' + encodeURIComponent(sticker.file_id));
      if (!/^(?:[\w-]+\/)*[\w-]+\.(webp|webm|tgs)$/i.test(file.file_path)) {
        throw new UserError('贴纸格式暂不支持。');
      }
      const bytes = await get('file/' + bot + file.file_path, remaining);
      if (!bytes.length) throw new Error();
      const ext = file.file_path.split('.').pop();
      files[String(index + 1).padStart(3, '0') + '.' + ext] = bytes;
      remaining -= bytes.length;
    }
    const archive = zipSync(files, { level: 0 });
    if (archive.length > 8 * 1024 * 1024) throw new UserError('贴纸包超过 8 MiB。');
    return { fileName: name + '.zip', buffer: Buffer.from(archive.buffer, archive.byteOffset, archive.length) };
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError('贴纸下载失败或超时，请检查包名、网络或 Telegram 配置。');
  }
}
