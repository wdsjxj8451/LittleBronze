import { createQQ, install } from './bot.js';
import { loadConfig, UserError } from './config.js';

let minute = 0;
let count = 0;

// 仅输出固定事件和配置字段名。SDK 使用默认的静默日志器。
function log(message) {
  const now = Math.floor(Date.now() / 60000);
  if (now !== minute) {
    minute = now;
    count = 0;
  }
  if (count++ < 30) console.log(new Date().toISOString(), message.slice(0, 100));
}

try {
  const config = loadConfig(process.env);
  const bot = createQQ(config);
  bot.on('ready', () => log('LittleBronze 已连接 QQ'));
  const dispose = install(bot, config, log);
  bot.on('resumed', () => log('QQ 连接已恢复'));
  bot.on('error', () => log('QQ SDK 发生错误'));
  bot.on('disconnected', () => log('QQ 连接断开'));
  process.once('SIGINT', () => bot.stop());
  process.once('SIGTERM', () => bot.stop());
  try {
    await bot.start();
  } finally {
    dispose();
  }
} catch (error) {
  log(error instanceof UserError ? error.message : '启动或连接失败，请检查 QQ 配置与网络');
  process.exitCode = 1;
}
