import { BizException } from '../errors/biz.exception';

/** 单个字节特征：offset 处必须等于 signature */
type Check = { offset: number; signature: number[] };
/** 一种合法的文件头结构（可能由多处特征组成，例如 WEBP 需要 RIFF + WEBP） */
type Variant = Check[];
/** 同一扩展名可接受多种结构（例如 ZIP 家族的本地头/空归档头） */
type Rules = Variant[];

const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));

const at = (offset: number, signature: number[]): Check => ({ offset, signature });

const ZIP_LOCAL: Variant = [at(0, [0x50, 0x4b, 0x03, 0x04])];
const ZIP_EMPTY: Variant = [at(0, [0x50, 0x4b, 0x05, 0x06])];
const OLE: Variant = [at(0, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])];

const RULES: Record<string, Rules> = {
  '.jpg': [[at(0, [0xff, 0xd8, 0xff])]],
  '.jpeg': [[at(0, [0xff, 0xd8, 0xff])]],
  '.png': [[at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])]],
  '.gif': [[at(0, ascii('GIF8'))]],
  '.bmp': [[at(0, ascii('BM'))]],
  '.webp': [[at(0, ascii('RIFF')), at(8, ascii('WEBP'))]],
  '.pdf': [[at(0, ascii('%PDF'))]],
  '.zip': [ZIP_LOCAL, ZIP_EMPTY],
  '.docx': [ZIP_LOCAL, ZIP_EMPTY],
  '.xlsx': [ZIP_LOCAL, ZIP_EMPTY],
  '.pptx': [ZIP_LOCAL, ZIP_EMPTY],
  '.rar': [[at(0, ascii('Rar!'))]],
  '.7z': [[at(0, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])]],
  // 老版 Office 使用 OLE 复合文档
  '.doc': [OLE],
  '.xls': [OLE],
  '.ppt': [OLE],
};

function variantMatches(buffer: Buffer, variant: Variant): boolean {
  return variant.every((check) => {
    if (buffer.length < check.offset + check.signature.length) return false;
    return check.signature.every((b, i) => buffer[check.offset + i] === b);
  });
}

/**
 * 附件魔数校验（评审 P1-7）：仅看扩展名与 Content-Type 可被伪造，
 * 上传统一按文件头校验真实类型；纯文本类型额外拒绝二进制内容。
 */
export function assertFileSignature(buffer: Buffer, ext: string): void {
  if (!buffer.length) throw BizException.param('文件内容为空');
  const rules = RULES[ext];
  if (rules) {
    if (!rules.some((variant) => variantMatches(buffer, variant))) {
      throw BizException.param(`文件内容与扩展名 ${ext} 不一致，已拒绝上传`);
    }
    return;
  }
  if (['.txt', '.csv'].includes(ext)) {
    const head = buffer.subarray(0, Math.min(buffer.length, 8192));
    if (head.includes(0x00)) throw BizException.param('文本类附件不能包含二进制内容，已拒绝上传');
    return;
  }
  throw BizException.param(`未支持的附件类型 ${ext}`);
}
