import { UserError } from './config.js';

// 同时限制声明长度和实际读取的字节数，覆盖分块传输和自动解压。
export async function readLimited(response, limit, sizeError) {
  if (!response.ok || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    if (!response.ok) throw new Error('HTTP ' + response.status);
    throw new UserError(sizeError);
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) throw new UserError(sizeError);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

export async function postModel(fetch, url, key, body, timeout, limit) {
  const headers = { Authorization: 'Bearer ' + key };
  if (!(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const signal = AbortSignal.timeout(timeout);
  try {
    const response = await fetch(url, { method: 'POST', headers, body, signal, redirect: 'error' });
    const bytes = await readLimited(response, limit, '模型返回的数据过大。');
    return JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    if (error instanceof UserError) throw error;
    if (signal.aborted) throw new UserError('模型请求超时，上游可能仍在处理。');
    throw new UserError('模型请求失败，请检查服务配置或稍后再试。');
  }
}
