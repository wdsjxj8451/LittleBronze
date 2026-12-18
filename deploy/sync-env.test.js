import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const script = fileURLToPath(new URL('./sync-env.js', import.meta.url));

test('升级补齐缺失的 API 地址，保留原配置，重复同步不写入重复字段', t => {
  const dir = mkdtempSync(join(tmpdir(), 'littlebronze-env-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'littlebronze.env');
  const secret = randomUUID();
  const before = [
    '# 自建 API',
    'QQBOT_APP_SECRET="' + secret + '"',
    'DEEPSEEK_API_KEY=',
    'OPENAI_IMAGE_MODEL=custom-model',
    '# OPENAI_BASE_URL=https://old.example.org/v1',
    'EXTRA=custom',
  ].join('\r\n');
  writeFileSync(file, before, { mode: 0o600 });
  const sync = () => execFileSync(process.execPath, [script, file], { encoding: 'utf8' });
  const output = sync();
  assert.ok(!output.includes(secret));
  const updated = readFileSync(file, 'utf8');
  assert.ok(updated.startsWith(before + '\r\n'));
  const env = parseEnv(updated);
  assert.equal(env.DEEPSEEK_BASE_URL, 'https://api.deepseek.com');
  assert.equal(env.OPENAI_BASE_URL, 'https://api.openai.com/v1');
  assert.equal(env.OPENAI_IMAGE_MODEL, 'custom-model');
  assert.equal(env.DEEPSEEK_API_KEY, '');
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);

  const custom = updated.replace(env.DEEPSEEK_BASE_URL, 'http://127.0.0.1:3000/v1');
  writeFileSync(file, custom);
  sync();
  assert.equal(readFileSync(file, 'utf8'), custom);
});
