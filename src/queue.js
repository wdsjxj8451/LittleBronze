import { randomBytes } from 'node:crypto';
import { UserError } from './config.js';
import { downloadImage, firstGifFrame } from './images.js';
import { generateImage } from './models.js';

export class ImageQueue {
  #waiting = [];
  #active = null;

  constructor(config, fetch, qq) {
    this.config = config;
    this.fetch = fetch;
    this.qq = qq;
  }

  stop() {
    this.#waiting.length = 0;
    this.#active?.controller.abort();
  }

  list(owner) {
    const tasks = [this.#active, ...this.#waiting].filter(job => job?.owner === owner);
    return tasks.map(job => job.id + '  ' + job.state).join('\n') || '当前会话中你没有进行中的任务。';
  }

  cancel(owner, id) {
    const index = this.#waiting.findIndex(job => job.owner === owner && job.id === id);
    if (index >= 0) {
      this.#waiting.splice(index, 1);
      return '已取消排队任务 ' + id + '。';
    }

    const job = this.#active;
    if (!job || job.owner !== owner || job.id !== id) return '未找到你的任务。';
    if (job.state === '回图中') return '图片已交给 QQ 发送，无法撤回。取消不保证停止生成或退费。';
    job.controller.abort();
    if (job.state === '准备中') return '已取消任务 ' + id + '，尚未提交生成请求。';

    // 上游已收到请求，保留并发席位到请求结束或超时，丢弃迟到的结果。
    job.state = '已取消，等待上游结束';
    return '已取消回图。请求已发给上游，取消不保证停止生成或退费。';
  }

  async submit(owner, target, prompt, urls) {
    if (this.#active && this.#waiting.length >= this.config.queueLimit) {
      throw new UserError('生图队列已满，请稍后再试。');
    }
    const id = randomBytes(6).toString('hex');
    const job = { owner, target, prompt, urls, id, state: '排队中', controller: new AbortController() };
    const mode = urls.length ? '图生图（' + urls.length + ' 张参考图）' : '文生图';
    const receipt = mode + '任务 ' + id + ' 已受理，可用 /cancel ' + id + ' 取消。';
    // 在异步回执前占位。回执失败时跳过该任务，避免用户不知情时产生费用。
    job.ack = this.qq.text(target, receipt);
    this.#waiting.push(job);
    if (!this.#active) void this.#drain();
    if (!await job.ack) {
      const index = this.#waiting.indexOf(job);
      if (index >= 0) this.#waiting.splice(index, 1);
    }
  }

  async #drain() {
    while (this.#waiting.length) {
      const job = this.#waiting.shift();
      this.#active = job;
      job.state = '准备中';
      const signal = job.controller.signal;
      try {
        if (!await job.ack || signal.aborted) continue;
        const references = [];
        let downloadBudget = this.config.imageBytes;
        let uploadBudget = this.config.imageBytes;
        for (const url of job.urls) {
          const image = await downloadImage(url, { ...this.config, imageBytes: downloadBudget },
            this.fetch, { signal, api: this.qq.api, allowGif: true });
          downloadBudget -= image.bytes.length;
          if (signal.aborted) break;
          const reference = image.type === 'image/gif' ? await firstGifFrame(image.bytes) : image;
          if (signal.aborted) break;
          uploadBudget -= reference.bytes.length;
          if (uploadBudget < 0) throw new UserError('GIF 转换后参考图合计过大，请缩小图片后重试。');
          references.push(reference);
        }
        if (signal.aborted) continue;
        job.state = '生成中';
        const bytes = await generateImage(this.config, this.fetch, job.prompt, references);
        if (signal.aborted) continue;
        job.state = '回图中';
        await this.qq.image(job.target, bytes);
      } catch (error) {
        if (!signal.aborted) {
          const reason = error instanceof UserError ? error.message : '生图任务失败。';
          await this.qq.text(job.target, job.id + ' ' + reason);
        }
      } finally {
        this.#active = null;
      }
    }
  }
}
