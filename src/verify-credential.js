import { readFile } from 'node:fs/promises';
import { parentPort, workerData } from 'node:worker_threads';
import init, { WasmReader } from '@contentauth/c2pa-wasm';
import { describeCredential } from './provenance.js';

// 只验证随图片传入的凭证，阻止读取图内链接或远程清单。
globalThis.fetch = async () => { throw new Error('offline'); };
const settings = {
  trust: { trust_anchors: await readFile(new URL('./c2pa-trust.crt', import.meta.url), 'utf8') },
  verify: { remote_manifest_fetch: false, verify_trust: true, ocsp_fetch: false },
  core: { allowed_network_hosts: [] },
};
const wasm = await readFile(new URL(import.meta.resolve('@contentauth/c2pa-wasm/c2pa.wasm')));
await init({ module_or_path: wasm });
let reader;
try {
  reader = await WasmReader.fromBytes(workerData.type, workerData.bytes, JSON.stringify(settings));
  parentPort.postMessage(describeCredential(JSON.parse(reader.json())));
} catch {
  parentPort.postMessage('无法判断。缺少有效的 C2PA 来源凭证。');
} finally {
  reader?.free();
}
