import { describe, expect, it } from 'vitest';
import { stripExif } from '../src/common/storage/exif-strip';

function jpegWithApp1(): Buffer {
  const payload = Buffer.from('Exif\0\0GPS-TRACK-SECRET', 'utf8');
  const seg = Buffer.alloc(4 + payload.length);
  seg[0] = 0xff;
  seg[1] = 0xe1;
  seg.writeUInt16BE(payload.length + 2, 2);
  payload.copy(seg, 4);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x0c, 0x01, 0x02]);
  const entropy = Buffer.from('IMAGE-DATA', 'utf8');
  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), seg, sos, entropy, eoi]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function pngWithText(): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = pngChunk('IHDR', Buffer.alloc(13));
  const text = pngChunk('tEXt', Buffer.from('Comment=GPS-SECRET', 'utf8'));
  const idat = pngChunk('IDAT', Buffer.from('PIXELS'));
  const iend = pngChunk('IEND', Buffer.alloc(0));
  return Buffer.concat([sig, ihdr, text, idat, iend]);
}

describe('RT3 S3.5 EXIF/GPS 剥离', () => {
  it('JPEG：移除 APP1 元数据段，保留图像数据与 EOI', () => {
    const src = jpegWithApp1();
    const { buffer, stripped } = stripExif(src, 'image/jpeg', '.jpg');
    expect(stripped).toBe(true);
    expect(buffer.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect(buffer.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]));
    expect(buffer.includes(Buffer.from('GPS-TRACK-SECRET', 'utf8'))).toBe(false);
    expect(buffer.includes(Buffer.from('IMAGE-DATA', 'utf8'))).toBe(true);
  });

  it('PNG：移除 tEXt 文本块，保留 IHDR/IDAT/IEND', () => {
    const src = pngWithText();
    const { buffer, stripped } = stripExif(src, 'image/png', '.png');
    expect(stripped).toBe(true);
    expect(buffer.includes(Buffer.from('GPS-SECRET', 'utf8'))).toBe(false);
    expect(buffer.includes(Buffer.from('IHDR', 'ascii'))).toBe(true);
    expect(buffer.includes(Buffer.from('IDAT', 'ascii'))).toBe(true);
    expect(buffer.includes(Buffer.from('IEND', 'ascii'))).toBe(true);
  });

  it('非图片格式：原样返回且不标记剥离', () => {
    const src = Buffer.from('pdf-bytes');
    const { buffer, stripped } = stripExif(src, 'application/pdf', '.pdf');
    expect(stripped).toBe(false);
    expect(buffer).toEqual(src);
  });

  it('损坏的 JPEG：不抛异常，且不泄露被裁剪标记', () => {
    const src = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00]);
    const { buffer, stripped } = stripExif(src, 'image/jpeg', '.jpg');
    expect(stripped).toBe(false);
    expect(buffer.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  });
});
