import { UserError } from './config.js';
import { postModel } from './http.js';
import { imageType } from './images.js';

export async function chat(config, fetch, history, prompt, image) {
  let content = prompt;
  if (image) {
    const url = 'data:' + image.type + ';base64,' + image.bytes.toString('base64');
    content = [
      { type: 'text', text: prompt },
      { type: 'image_url', image_url: { url } },
    ];
  }

  const body = {
    model: config.deepseekModel,
    messages: [...history, { role: 'user', content }],
    max_tokens: 1200,
  };
  // 部分兼容服务只接受标准 Chat Completions 字段。
  if (new URL(config.deepseekBaseUrl).hostname === 'api.deepseek.com') {
    body.thinking = { type: 'disabled' };
  }
  const result = await postModel(fetch, config.deepseekBaseUrl + '/chat/completions',
    config.deepseekKey, body, config.chatMs, 256 * 1024);

  const answer = result?.choices?.[0]?.message?.content;
  if (typeof answer !== 'string' || !answer.trim()) throw new UserError('模型没有返回文字。');
  const characters = Array.from(answer.trim());
  return characters.length > 1800 ? characters.slice(0, 1799).join('') + '…' : answer.trim();
}

export async function generateImage(config, fetch, prompt, images = []) {
  let body = { model: config.imageModel, prompt, n: 1, output_format: 'jpeg' };
  if (images.length) {
    const form = new FormData();
    for (const [name, value] of Object.entries(body)) form.set(name, String(value));
    const field = images.length === 1 ? 'image' : 'image[]';
    for (const [index, image] of images.entries()) {
      const file = new Blob([image.bytes], { type: image.type });
      form.append(field, file, 'reference-' + index + '.' + image.type.split('/')[1]);
    }
    body = form;
  }
  const endpoint = images.length ? 'edits' : 'generations';
  const base64Limit = 4 * Math.ceil(config.imageBytes / 3);
  const result = await postModel(fetch, config.openaiBaseUrl + '/images/' + endpoint,
    config.openaiKey, body, config.imageMs, base64Limit + 64 * 1024);
  const encoded = result?.data?.[0]?.b64_json;
  if (typeof encoded !== 'string' || encoded.length > base64Limit ||
      encoded.length % 4 || /[^A-Za-z0-9+/=]/.test(encoded)) {
    throw new UserError('生成图片过大或数据无效。');
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > config.imageBytes || !imageType(bytes)) {
    throw new UserError('生成图片过大或格式无效。');
  }
  return bytes;
}
