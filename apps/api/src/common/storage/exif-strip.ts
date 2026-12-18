/**
 * RT3 S3.5 图片 EXIF/GPS 剥离（无第三方图像库依赖的纯实现）。
 *
 * 目标：JPEG/PNG 上传时剥离 EXIF、XMP、GPS 等元数据块；不重编码像素，避免画质损失。
 * - JPEG：丢弃 APP1~APP15 元数据段（EXIF/XMP/Photoshop/ICC 等），保留 SOI/SOS/EOI 与 APP0 JFIF。
 * - PNG：丢弃 tEXt / iTXt / eXIf / zTXt 文本与元数据块，保留 IHDR/IDAT/PLTE/IEND。
 * - WebP/HEIC 等格式暂不解析元数据，原样保留（stripped=false），留待引入图像处理库后补齐。
 *
 * 任何解析异常都回退到原 buffer，绝不因剥离失败阻断上传。
 */

const JPEG_METADATA_MARKERS = new Set([
  0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xeb, 0xec, 0xed, 0xee, 0xef,
]);

function stripJpeg(buf: Buffer): { buffer: Buffer; stripped: boolean } {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return { buffer: buf, stripped: false };
  const out: Buffer[] = [buf.slice(0, 2)];
  let dropped = false;
  let i = 2;
  try {
    while (i + 4 <= buf.length) {
      if (buf[i] !== 0xff) {
        out.push(buf.slice(i));
        break;
      }
      const marker = buf[i + 1];
      if (marker === 0xd9 || marker === 0xda) {
        out.push(buf.slice(i));
        break;
      }
      //  standalone markers 与 RSTn 无长度字段
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const len = buf.readUInt16BE(i + 2);
      if (len < 2 || i + 2 + len > buf.length) {
        out.push(buf.slice(i));
        break;
      }
      if (JPEG_METADATA_MARKERS.has(marker)) {
        dropped = true;
      } else {
        out.push(buf.slice(i, i + 2 + len));
      }
      i += 2 + len;
    }
  } catch {
    return { buffer: buf, stripped: false };
  }
  return { buffer: Buffer.concat(out), stripped: dropped };
}

const PNG_DROP_CHUNKS = new Set(['tEXt', 'iTXt', 'eXIf', 'zTXt']);

function stripPng(buf: Buffer): { buffer: Buffer; stripped: boolean } {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length < 8 || sig.some((b, k) => buf[k] !== b)) return { buffer: buf, stripped: false };
  const out: Buffer[] = [buf.slice(0, 8)];
  let dropped = false;
  let i = 8;
  try {
    while (i + 12 <= buf.length) {
      const len = buf.readUInt32BE(i);
      const type = buf.slice(i + 4, i + 8).toString('ascii');
      const end = i + 12 + len;
      if (end > buf.length) {
        out.push(buf.slice(i));
        break;
      }
      if (PNG_DROP_CHUNKS.has(type)) {
        dropped = true;
      } else {
        out.push(buf.slice(i, end));
      }
      i = end;
    }
  } catch {
    return { buffer: buf, stripped: false };
  }
  return { buffer: Buffer.concat(out), stripped: dropped };
}

export interface ExifStripResult {
  buffer: Buffer;
  /** 是否确实剥离到了元数据块；false 表示格式不支持或未发现元数据 */
  stripped: boolean;
}

/** 按 MIME/扩展名选择剥离器；非图片或解析失败时原样返回。 */
export function stripExif(buffer: Buffer, mime?: string, ext?: string): ExifStripResult {
  const kind = `${mime ?? ''} ${ext ?? ''}`.toLowerCase();
  if (kind.includes('jpeg') || kind.includes('jpg')) return stripJpeg(buffer);
  if (kind.includes('png')) return stripPng(buffer);
  return { buffer, stripped: false };
}
