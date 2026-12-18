import { readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { parseEnv } from 'node:util';

function syncEnv(file) {
  const target = realpathSync(file);
  const current = readFileSync(target, 'utf8');
  const existing = parseEnv(current);
  const template = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
  const missing = Object.entries(parseEnv(template))
    .filter(([name]) => !Object.hasOwn(existing, name));
  if (!missing.length) {
    console.log('配置字段已齐全。');
    return;
  }

  // 保留注释、引号和用户设置，写完后在同一目录原子替换。
  const newline = current.includes('\r\n') ? '\r\n' : '\n';
  const lines = missing.map(([name, value]) => name + '=' + value);
  const updated = current + newline + lines.join(newline) + newline;
  const temporary = target + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, updated, { mode: 0o600, flag: 'wx' });
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
  console.log('已补充配置字段 ' + missing.map(([name]) => name).join('、'));
}

try {
  syncEnv(process.argv[2] || '.env');
} catch {
  console.error('配置同步失败，请检查配置文件是否存在、格式是否正确以及目录写入权限。');
  process.exitCode = 1;
}
