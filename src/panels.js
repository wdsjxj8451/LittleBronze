import { setTimeout as delay } from 'node:timers/promises';

const commands = [
  { name: '/ping', desc: '检查在线' },
  { name: '/help', desc: '查看命令' },
  { name: '/openid', desc: '查看自己的 OpenID' },
  { name: '/deepseek', desc: '聊天或附图提问', argument: '<内容>' },
  { name: '/gptimage', desc: '生图或附图编辑', argument: '<提示词>' },
  { name: '/img2img', desc: '图生图，附一至三张图', argument: '<提示词>' },
  { name: '/xdjx', desc: '解释图片或文字的笑点' },
  { name: '/true', desc: '联网核查并列出来源' },
  { name: '/search', desc: '以图搜图' },
  { name: '/synth', desc: '验证图片来源凭证' },
  { name: '/mirror', desc: '保留指定半边并镜像', argument: '<左/右/上/下>' },
  { name: '/sticker', desc: '下载贴纸包 ZIP', argument: '<Telegram 链接>' },
  { name: '/write', desc: '写小说或续写', argument: '<题材或续写>' },
  { name: '/export', desc: '导出本次小说 TXT' },
  { name: '/tasks', desc: '查看自己的生图任务' },
  { name: '/cancel', desc: '取消自己的生图任务', argument: '<ID>' },
];

export const help = [
  'LittleBronze · 群里请先 @LittleBronze，私聊直接发送',
  ...commands.map(({ name, argument, desc }) => [name, argument, desc].filter(Boolean).join(' ')),
  '已提交的任务取消时不保证停止生成或退费。',
].join('\n');

export const commandNames = new Set(commands.map(command => command.name));
const panel = {
  remark: 'LittleBronze',
  items: commands.map(({ name, desc }) => ({ type: 'command', name, desc, only_admin: false })),
};

function matches(items) {
  return items?.length === panel.items.length && panel.items.every(({ name, desc }, index) => {
    const item = items[index];
    return item?.type === 'command' && item.name === name && item.desc === desc && !item.only_admin;
  });
}

async function syncScope(api, scope) {
  // QQ 每个机器人最多 20 个面板，列表若被截断则避免误建全局面板。
  const list = await api.get('/v2/panels', { scope, limit: 50 });
  if (list?.code || list?.next_cursor || list?.is_end === false) throw new Error();
  const records = list?.records ?? (list?.is_end === true ? [] : null);
  if (!Array.isArray(records)) throw new Error();

  const globalPanels = records.filter(record => record.target_type === 'all');
  if (globalPanels.length === 0) {
    if (records.some(record => record.target_type !== 'specific')) throw new Error();
    const result = await api.post('/v2/panels', { scope, target_type: 'all', panel });
    if (!result?.panel_id) throw new Error();
    return '已创建';
  }

  const [record] = globalPanels;
  if (globalPanels.length !== 1 || record.scope !== scope || record.panel?.remark !== panel.remark) {
    return '已有其他全局面板，跳过同步';
  }
  if (matches(record.panel.items)) return '已就绪';

  const version = record.version ?? record.panel.version;
  if (!record.panel_id || !Number.isInteger(version)) throw new Error();
  const result = await api.put('/v2/panels/' + encodeURIComponent(record.panel_id), {
    panel: { ...panel, version },
  });
  if (!Number.isInteger(result?.version)) throw new Error();
  return '已更新';
}

export async function syncPanels(api, log, signal) {
  for (const [scope, label] of [['c2c', '私聊'], ['group', '群聊']]) {
    for (let attempt = 0; attempt < 2 && !signal.aborted; attempt++) {
      try {
        const status = await syncScope(api, scope);
        log(label + '指令面板' + status);
        break;
      } catch (error) {
        const code = Number(error.bizCode ?? error.httpStatus);
        if (code === 40030009 && attempt === 0) {
          // 前一次写入可能仍在处理，等待后重新查询再决定是否写入。
          await delay(6500, undefined, { signal }).catch(() => {});
          continue;
        }
        const detail = Number.isSafeInteger(code) ? '，错误码 ' + code : '';
        log(label + '指令面板同步失败' + detail);
        break;
      }
    }
  }
}
