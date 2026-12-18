import { Worker } from 'node:worker_threads';

export function describeCredential(store) {
  const manifest = store.manifests?.[store.active_manifest];
  if (!manifest || !['Valid', 'Trusted'].includes(store.validation_state)) {
    return '无法判断。缺少有效的 C2PA 来源凭证。';
  }
  const actions = (manifest.assertions ?? [])
    .filter(item => /^c2pa\.actions(?:\.v\d+)?$/.test(item.label))
    .flatMap(item => item.data?.actions ?? []);
  const ai = actions.some(action =>
    /^https?:\/\/cv\.iptc\.org\/newscodes\/digitalsourcetype\/(?:trainedAlgorithmicMedia|compositeWithTrainedAlgorithmicMedia)$/
      .test(action.digitalSourceType));
  if (store.validation_state !== 'Trusted') {
    return '无法判断。C2PA 完整性校验通过，签名者信任关系未确认。';
  }
  return ai ? '可信 C2PA 凭证记录了生成式 AI 创作或合成操作。'
    : '无法判断。可信 C2PA 凭证中未发现明确的生成式 AI 操作记录。';
}

// 在同一进程内用短生命周期线程隔离 WASM，避免长期持有其峰值内存。
export async function inspectCredentials(image) {
  const worker = new Worker(new URL('./verify-credential.js', import.meta.url), {
    workerData: image, env: {}, resourceLimits: { maxOldGenerationSizeMb: 48 },
  });
  let timeout;
  try {
    return await new Promise(resolve => {
      const unknown = () => resolve('无法判断。未能验证图片的来源凭证。');
      timeout = setTimeout(unknown, 12000);
      worker.once('message', resolve);
      worker.once('error', unknown);
      worker.once('exit', unknown);
    });
  } finally {
    clearTimeout(timeout);
    await worker.terminate();
  }
}
