import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { Client as MinioClient } from 'minio';
import { PrismaService } from '../prisma/prisma.module';
import { BizException } from '../errors/biz.exception';
import { assertFileSignature } from './file-signature';
import { stripExif } from './exif-strip';

export interface UploadMeta {
  originalName: string;
  mime?: string;
  bizType?: string;
  bizId?: bigint;
  orgId?: bigint | null;
  customerId?: bigint | null;
  uploaderId?: bigint;
  attachmentCategory?: string | null;
  certNo?: string | null;
  certIssuer?: string | null;
  validFrom?: Date | null;
  validUntil?: Date | null;
  sourceNote?: string | null;
}

/** 仅允许业务附件类型；HTML/SVG/脚本一律拒绝，避免同源存储型 XSS。 */
const SAFE_EXT = new Set([
  '.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.txt', '.csv', '.zip', '.rar', '.7z',
]);
const BLOCKED_MIME = /^(text\/html|text\/xml|application\/xhtml|application\/xml|image\/svg|application\/javascript|text\/javascript)/i;

/**
 * 附件存储：生产走 MinIO（S3 兼容），未配置时落本地 uploads/（仅开发）。
 * 所有附件必须先登记 sys_file，业务表只保存 file_id，禁止直接存 URL。
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger('Storage');
  private readonly client: MinioClient | null;
  private readonly bucket = process.env.MINIO_BUCKET ?? 'equiphare';
  private readonly localDir = resolve(process.env.UPLOAD_DIR?.trim() || join(process.cwd(), 'uploads'));
  readonly mode: 'minio' | 'local';

  constructor(private readonly prisma: PrismaService) {
    const endpoint = process.env.MINIO_ENDPOINT?.trim();
    if (endpoint) {
      this.client = new MinioClient({
        endPoint: endpoint,
        port: Number(process.env.MINIO_PORT ?? 9000),
        useSSL: process.env.MINIO_USE_SSL === 'true',
        accessKey: process.env.MINIO_ACCESS_KEY,
        secretKey: process.env.MINIO_SECRET_KEY,
      });
      this.mode = 'minio';
      void this.ensureBucket();
    } else {
      this.client = null;
      this.mode = 'local';
      // 生产韧性（评审 P1-6）：生产默认要求对象存储；单实例且使用持久卷时才能显式降级到本地磁盘。
      if (process.env.NODE_ENV === 'production' && process.env.SINGLE_NODE_MODE !== 'true') {
        throw new Error('生产环境必须配置 MINIO_ENDPOINT（对象存储）；若确为单实例部署，请显式设置 SINGLE_NODE_MODE=true');
      }
      mkdirSync(this.localDir, { recursive: true });
      if (process.env.NODE_ENV === 'production') {
        this.logger.error('SINGLE_NODE_MODE=true：附件落本地磁盘，必须挂载持久卷并纳入备份，仅允许单实例部署');
      }
    }
  }

  private async ensureBucket() {
    if (!this.client) return;
    try {
      if (!(await this.client.bucketExists(this.bucket))) await this.client.makeBucket(this.bucket);
    } catch (e) {
      this.logger.error(`MinIO 初始化失败：${(e as Error).message}`);
    }
  }

  async upload(buffer: Buffer, meta: UploadMeta): Promise<{ id: string; url: string }> {
    const ext = extname(meta.originalName).toLowerCase();
    if (!SAFE_EXT.has(ext)) {
      throw BizException.param('不支持的文件类型，仅允许图片、PDF、Office 文档、文本与压缩包');
    }
    if (meta.mime && BLOCKED_MIME.test(meta.mime)) {
      throw BizException.param('禁止上传 HTML/SVG/脚本类文件');
    }
    assertFileSignature(buffer, ext);
    // RT3 S3.5：图片上传前剥离 EXIF/GPS 等元数据；非图片或解析失败保持原样。
    const exif = stripExif(buffer, meta.mime, ext);
    buffer = exif.buffer;
    const safeBizType = (meta.bizType ?? 'common').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'common';
    const datePath = new Date().toISOString().slice(0, 10);
    const objectKey = `${safeBizType}/${datePath}/${randomUUID()}${ext}`;
    const sha256 = createHash('sha256').update(buffer).digest('hex');

    if (this.client) {
      await this.client.putObject(this.bucket, objectKey, buffer, buffer.length, {
        'Content-Type': meta.mime ?? 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(meta.originalName)}"`,
      });
    } else {
      const full = join(this.localDir, objectKey.replace(/\//g, '_'));
      writeFileSync(full, buffer);
    }

    const file = await this.prisma.sys_file.create({
      data: {
        original_name: meta.originalName.slice(0, 255),
        object_key: objectKey,
        bucket: this.bucket,
        mime: meta.mime?.slice(0, 128),
        size: BigInt(buffer.length),
        sha256,
        biz_type: safeBizType,
        biz_id: meta.bizId,
        org_id: meta.orgId ?? null,
        customer_id: meta.customerId ?? null,
        uploader_id: meta.uploaderId,
        attachment_category: meta.attachmentCategory ?? null,
        cert_no: meta.certNo ?? null,
        cert_issuer: meta.certIssuer ?? null,
        valid_from: meta.validFrom ?? null,
        valid_until: meta.validUntil ?? null,
        source_note: meta.sourceNote ?? null,
      },
    });
    return { id: file.id.toString(), url: await this.getUrl(file.id.toString()) };
  }

  async getUrl(fileId: string): Promise<string> {
    const file = await this.prisma.sys_file.findFirst({ where: { id: BigInt(fileId), is_deleted: 0 } });
    if (!file) return '';
    if (this.client) {
      // 下载签名短时效（评审 P1-7）：默认 5 分钟，可由 DOWNLOAD_SIGN_TTL 调整，最长 24 小时，
      // 避免长期有效的预签名地址被转发后无限期可用。
      const ttl = Math.min(Math.max(Number(process.env.DOWNLOAD_SIGN_TTL ?? 300) || 300, 60), 86400);
      return this.client.presignedGetObject(file.bucket, file.object_key, ttl, {
        'response-content-disposition': `attachment; filename="${encodeURIComponent(file.original_name)}"`,
      });
    }
    return `/api/v1/system/files/${file.id}/download`;
  }

  readLocal(fileId: string): { path: string; name: string } | null {
    const file = fileId ? null : null;
    void file;
    return null;
  }

  async getLocalPath(objectKey: string): Promise<string | null> {
    const p = join(this.localDir, objectKey.replace(/\//g, '_'));
    if (!p.startsWith(this.localDir)) return null;
    return existsSync(p) ? p : null;
  }

  streamLocal(objectKey: string) {
    return createReadStream(join(this.localDir, objectKey.replace(/\//g, '_')));
  }
}

@Global()
@Module({ providers: [StorageService], exports: [StorageService] })
export class StorageModule {}
