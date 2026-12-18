export class UserError extends Error {}

export function loadConfig(env) {
  function baseUrl(name, fallback) {
    const value = env[name]?.trim() || fallback;
    const url = URL.parse(value);
    if (!url || !/^https?:\/\//i.test(value) || /[\s\\?#]/.test(value) ||
        url.username || url.password) {
      throw new UserError(name + ' 应为 HTTP(S) 基础地址，请移除凭据、查询参数和片段');
    }
    return url.href.replace(/\/+$/, '');
  }

  function integer(name, fallback, min, max) {
    const value = Number(env[name]?.trim() || fallback);
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new UserError(name + ' 必须是 ' + min + ' 到 ' + max + ' 的整数');
    }
    return value;
  }

  const appId = env.QQBOT_APP_ID?.trim();
  const appSecret = env.QQBOT_APP_SECRET?.trim();
  if (!appId || !appSecret) {
    throw new UserError('请设置 QQBOT_APP_ID 和 QQBOT_APP_SECRET');
  }

  return {
    appId,
    appSecret,
    deepseekBaseUrl: baseUrl('DEEPSEEK_BASE_URL', 'https://api.deepseek.com'),
    deepseekKey: env.DEEPSEEK_API_KEY?.trim(),
    deepseekModel: env.DEEPSEEK_MODEL?.trim() || 'deepseek-flash',
    openaiBaseUrl: baseUrl('OPENAI_BASE_URL', 'https://api.openai.com/v1'),
    openaiKey: env.OPENAI_API_KEY?.trim(),
    imageModel: env.OPENAI_IMAGE_MODEL?.trim() || 'gpt-image-2.6-flare',
    tavilyKey: env.TAVILY_API_KEY?.trim(),
    visionKey: env.GOOGLE_VISION_API_KEY?.trim(),
    telegramToken: env.TELEGRAM_BOT_TOKEN?.trim(),
    queueLimit: integer('IMAGE_QUEUE_LIMIT', 4, 0, 20),
    rounds: integer('CONTEXT_ROUNDS', 4, 1, 10),
    imageBytes: integer('MAX_IMAGE_MB', 4, 1, 8) * 1024 * 1024,
    downloadMs: integer('DOWNLOAD_TIMEOUT_MS', 15000, 1000, 60000),
    chatMs: integer('CHAT_TIMEOUT_MS', 45000, 1000, 120000),
    imageMs: integer('IMAGE_TIMEOUT_MS', 150000, 1000, 300000),
  };
}
