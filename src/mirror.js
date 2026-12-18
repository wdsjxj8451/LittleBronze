import sharp from 'sharp';
import { UserError } from './config.js';

sharp.cache(false);
sharp.concurrency(1);

export async function mirror(image, direction, limit) {
  const source = sharp(image.bytes, { animated: true, limitInputPixels: 8_000_000, failOn: 'error' });
  try {
    const metadata = await source.metadata();
    if ((metadata.pages ?? 1) > 120 || metadata.width * metadata.height > 8_000_000) {
      throw new UserError('图片过大，请使用最多 120 帧、合计 800 万像素以内的图片。');
    }
    const { data, info } = await source.autoOrient().toColourspace('srgb').ensureAlpha()
      .raw().timeout({ seconds: 10 }).toBuffer({ resolveWithObject: true });
    const { width, height, channels } = info;
    const pageHeight = info.pageHeight || height;
    const stride = width * channels;
    // 对每一帧独立复制，奇数宽高时保留中央行或列。
    if (direction === 'left' || direction === 'right') {
      const pixels = new Uint32Array(data.buffer, data.byteOffset, width * height);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < Math.floor(width / 2); x++) {
          const left = y * width + x;
          const right = (y + 1) * width - 1 - x;
          if (direction === 'left') pixels[right] = pixels[left];
          else pixels[left] = pixels[right];
        }
      }
    } else {
      for (let frame = 0; frame < height; frame += pageHeight) {
        for (let y = 0; y < Math.floor(pageHeight / 2); y++) {
          const top = (frame + y) * stride;
          const bottom = (frame + pageHeight - 1 - y) * stride;
          if (direction === 'top') data.copy(data, bottom, top, top + stride);
          else data.copy(data, top, bottom, bottom + stride);
        }
      }
    }
    const output = sharp(data, { raw: { width, height, channels, pageHeight } });
    if (metadata.format === 'gif' || metadata.pages > 1) {
      output.gif({ delay: metadata.delay, loop: metadata.loop, keepDuplicateFrames: true });
    } else {
      output.png();
    }
    const bytes = await output.timeout({ seconds: 15 }).toBuffer();
    if (bytes.length > limit) throw new UserError('镜像结果过大，请缩小图片后再试。');
    return bytes;
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError('无法镜像，请检查图片格式、像素数或帧数。');
  }
}
