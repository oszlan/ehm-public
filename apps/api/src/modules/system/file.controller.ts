import { Controller, Delete, Get, Param, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { PrismaService } from '../../common/prisma/prisma.module';
import { StorageService } from '../../common/storage/storage.module';
import { ScopeService } from '../../common/security/scope.service';
import { FieldPermissionService } from '../../common/security/field-permission.service';
import { AuditService } from '../../common/audit/audit.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { UserContext } from '../../common/auth/user-context';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { toId } from '../../common/utils/id';
import { PageQueryDto, pageResult } from '../../common/dto/page.dto';
import {
  categoryLabel,
  domainOfBizType,
  isCategoryForDomain,
  listCategoriesByDomain,
  normalizeAttachmentCategory,
  isCertCategory,
} from '@equiphare/shared';

/** 附件：上传即登记 sys_file；业务表只存 file_id（docs/07 文件规范） */
@ApiTags('系统-文件与消息')
@Controller('system')
export class FileController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
    private readonly fieldPerm: FieldPermissionService,
  ) {}

  /**
   * 下载门禁（S3.6）：归属校验通过后，证照类附件还需角色具备 file.download 下载授权；
   * 客户本人、超级管理员、非证照通用类别放行。403 响应体不返回文件名/路径/大小。
   */
  private async assertDownloadAllowed(user: UserContext, file: { attachment_category: string | null; customer_id: bigint | null }) {
    if (user.isSuper || user.type === 'CUSTOMER') return;
    if (!isCertCategory(file.attachment_category)) return;
    await this.fieldPerm.assertDownloadAllowed(user, 'file', 'download');
  }

  /** 附件归属：上传者本人、同组织非 SELF 员工、或文件归属客户本人；超级管理员例外。拒绝访问写审计。 */
  private async assertFileAccess(user: UserContext, file: { id: bigint; uploader_id: bigint | null; org_id: bigint | null; customer_id: bigint | null }) {
    try {
      await this.checkFileAccess(user, file);
    } catch (e) {
      if (e instanceof BizException) {
        await this.audit.log({
          module: 'file.access',
          action: 'FILE_DENIED',
          targetType: 'SYS_FILE',
          targetId: file.id.toString(),
          after: { reason: e.message },
          operator: user,
        });
      }
      throw e;
    }
  }

  private async checkFileAccess(user: UserContext, file: { uploader_id: bigint | null; org_id: bigint | null; customer_id: bigint | null }) {
    if (user.isSuper) return;
    if (file.uploader_id?.toString() === user.userId) return;
    if (user.type === 'CUSTOMER') {
      if (file.customer_id?.toString() === user.customerId) return;
    } else if (this.scope.isSelfOnly(user)) {
      // SELF-only 业务员只能看本人上传的附件；同组织他人附件不外泄。
      if (file.customer_id) {
        await this.scope.assertCustomerScope(user, file.customer_id, '附件所属客户');
        return;
      }
      throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '无权访问该附件', 403);
    } else if (file.org_id) {
      await this.scope.assertOrg(user, file.org_id);
      return;
    } else if (file.customer_id) {
      const customer = await this.prisma.crm_customer.findFirst({
        where: { id: file.customer_id },
        select: { org_id: true, owner_user_id: true },
      });
      await this.scope.assertOwnerOrOrg(user, customer, '访问客户附件');
      return;
    }
    throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '无权访问该附件', 403);
  }

  /** 上传前校验业务对象归属，避免把附件挂到无权访问的客户/合同/订单/设备上。 */
  private async assertBizAccess(user: UserContext, bizType: string, bizId: bigint) {
    const type = bizType.toLowerCase();
    if (type === 'customer') {
      const row = await this.prisma.crm_customer.findFirst({ where: { id: bizId, is_deleted: 0 }, select: { org_id: true, owner_user_id: true } });
      if (!row) throw BizException.notFound('客户不存在');
      if (user.type === 'CUSTOMER') {
        const contact = await this.prisma.crm_contact.findFirst({ where: { id: BigInt(user.userId), customer_id: bizId, is_deleted: 0 }, select: { id: true } });
        if (!contact) throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '无权为该客户上传附件', 403);
      } else {
        await this.scope.assertOwnerOrOrg(user, row, '上传客户附件');
      }
      return;
    }
    if (type === 'lead') {
      const row = await this.prisma.crm_lead.findFirst({ where: { id: bizId, is_deleted: 0 }, select: { org_id: true, submitter_id: true } });
      if (!row) throw BizException.notFound('报备线索不存在');
      if (user.isSuper) return;
      if (row.submitter_id?.toString() === user.userId) return;
      if (user.type === 'CUSTOMER') throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '客户不能上传报备附件', 403);
      if (row.org_id) return void (await this.scope.assertOrg(user, row.org_id));
      throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '无权为该报备上传附件', 403);
    }
    if (type === 'contract') return void (await this.scope.assertContract(user, bizId));
    if (type === 'order') return void (await this.scope.assertOrder(user, bizId));
    if (type === 'equipment') return void (await this.scope.assertEquipment(user, bizId));
    if (type === 'common' || !type) return;
    if (user.type === 'CUSTOMER') throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '客户只能向本人业务单据上传附件', 403);
  }

  @Post('files/presign')
  @ApiOperation({ summary: '获取直传信息（MinIO 模式返回预签名 PUT，本地模式返回上传地址）' })
  presign(@Query('filename') filename: string) {
    if (!filename) throw BizException.param('filename 不能为空');
    return {
      mode: this.storage.mode,
      uploadUrl: '/api/v1/system/files',
      note: '本地/开发模式请直接 POST 上传；生产 MinIO 模式返回预签名地址',
    };
  }

  @Post('files')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 20 * 1024 * 1024, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: '上传文件（最大 20MB，登记 sys_file）' })
  async upload(
    @UploadedFile() file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    @CurrentUser() user: UserContext,
    @Query('bizType') bizType?: string,
    @Query('bizId') bizId?: string,
    @Query('category') category?: string,
    @Query('certNo') certNo?: string,
    @Query('certIssuer') certIssuer?: string,
    @Query('validFrom') validFrom?: string,
    @Query('validUntil') validUntil?: string,
    @Query('sourceNote') sourceNote?: string,
  ) {
    if (!file) throw BizException.param('未接收到文件');
    if (file.size > 20 * 1024 * 1024) throw BizException.param('文件不能超过 20MB');
    // multipart filename 由 multer 按 latin1 解码，中文文件名会变成单字节乱码；
    // 仅在“看起来是 latin1 误解码”且能无损还原为 UTF-8 时纠正，避免误改正常文件名。
    const rawName = String(file.originalname ?? '');
    let originalName = rawName;
    if (/[\u0080-\u00ff]/.test(rawName) && !/[\u4e00-\u9fa5]/.test(rawName)) {
      const decoded = Buffer.from(rawName, 'latin1').toString('utf8');
      if (decoded && !decoded.includes('\ufffd')) originalName = decoded;
    }
    const bizTypeValue = bizType ?? 'common';
    const domain = domainOfBizType(bizTypeValue);
    const bizIdValue = bizId ? toId(bizId) : undefined;
    // 附件必须挂在已保存的业务单据上；通用临时附件除外
    if (domain !== 'COMMON' && !bizIdValue) throw BizException.param('请先保存业务单据后再上传附件');
    if (bizIdValue) await this.assertBizAccess(user, bizTypeValue, bizIdValue);
    const normalizedCategory = normalizeAttachmentCategory(category);
    if (category && !normalizedCategory) throw BizException.param('附件类别未登记');
    if (normalizedCategory && !isCategoryForDomain(normalizedCategory, domain)) {
      throw BizException.param('附件类别与业务对象不匹配');
    }
    const parseDate = (v?: string): Date | null => {
      if (!v) return null;
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) throw BizException.param('日期格式不正确');
      return d;
    };
    const result = await this.storage.upload(file.buffer, {
      originalName,
      mime: file.mimetype,
      bizType: bizTypeValue,
      bizId: bizIdValue,
      orgId: user.type === 'CUSTOMER' ? null : user.primaryOrgId ? BigInt(user.primaryOrgId) : null,
      customerId: user.type === 'CUSTOMER' && user.customerId ? BigInt(user.customerId) : null,
      uploaderId: BigInt(user.userId),
      attachmentCategory: normalizedCategory,
      certNo: certNo?.trim() || null,
      certIssuer: certIssuer?.trim() || null,
      validFrom: parseDate(validFrom),
      validUntil: parseDate(validUntil),
      sourceNote: sourceNote?.trim() || null,
    });
    // 设备照片上传后，若该设备还没有主照片，则首张自动成为主照片，台账列表即可见缩略图
    if (bizIdValue && bizTypeValue.toLowerCase() === 'equipment' && normalizedCategory === 'PHOTO') {
      await this.prisma.eq_equipment.updateMany({
        where: { id: bizIdValue, OR: [{ main_photo_file_id: null }] },
        data: { main_photo_file_id: BigInt(result.id) },
      });
    }
    return result;
  }

  @Get('files/categories')
  @ApiOperation({ summary: '附件类别目录（按业务对象返回受控类别与证照标记）' })
  listCategories(@Query('bizType') bizType?: string) {
    const domain = domainOfBizType(bizType);
    return listCategoriesByDomain(domain).map((c) => ({
      code: c.code,
      label: c.label,
      domain: c.domain,
      cert: c.cert,
    }));
  }

  @Get('files')
  @ApiOperation({ summary: '按业务对象列出附件（设备照片、证照、客户资质、合同附件）' })
  async list(
    @Query('bizType') bizType: string,
    @Query('bizId') bizId: string,
    @CurrentUser() user: UserContext,
  ) {
    if (!bizType || !bizId) throw BizException.param('bizType 与 bizId 不能为空');
    const id = toId(bizId);
    await this.assertBizAccess(user, bizType, id);
    const rows = await this.prisma.sys_file.findMany({
      where: { biz_type: bizType, biz_id: id, is_deleted: 0 },
      orderBy: { id: 'desc' },
    });
    return rows.map((f) => ({
      id: f.id.toString(),
      name: f.original_name,
      originalName: f.original_name,
      mime: f.mime,
      size: Number(f.size),
      bizType: f.biz_type,
      bizId: f.biz_id?.toString() ?? null,
      uploaderId: f.uploader_id?.toString() ?? null,
      category: f.attachment_category ?? null,
      categoryLabel: categoryLabel(f.attachment_category),
      certNo: f.cert_no ?? null,
      certIssuer: f.cert_issuer ?? null,
      validFrom: f.valid_from,
      validUntil: f.valid_until,
      sourceNote: f.source_note ?? null,
      createdAt: f.created_at,
      url: `/api/v1/system/files/${f.id}/download`,
    }));
  }

  @Delete('files/:id')
  @ApiOperation({ summary: '删除附件（软删除；仅上传者、同组织管理员或超级管理员）' })
  async remove(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const file = await this.prisma.sys_file.findFirst({ where: { id: toId(id), is_deleted: 0 } });
    if (!file) throw BizException.notFound('文件不存在');
    await this.assertFileAccess(user, file);
    const isUploader = file.uploader_id?.toString() === user.userId;
    if (!isUploader && !user.isSuper && !user.perms.includes('system:file:delete')) {
      throw new BizException(ErrorCode.NO_PERMISSION, '仅上传者或管理员可删除附件', 403);
    }
    await this.prisma.sys_file.update({ where: { id: file.id }, data: { is_deleted: 1 } });
    // 主照片被删除时清空指针，前端回落通用占位图，避免列表出现坏图
    if (file.biz_type?.toLowerCase() === 'equipment' && file.biz_id) {
      await this.prisma.eq_equipment.updateMany({
        where: { id: file.biz_id, main_photo_file_id: file.id },
        data: { main_photo_file_id: null },
      });
    }
    return { id: id, deleted: true };
  }

  @Get('files/:id/url')
  @ApiOperation({ summary: '获取短期下载地址（预签名，默认 5 分钟，见 DOWNLOAD_SIGN_TTL）' })
  async url(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const file = await this.prisma.sys_file.findFirst({ where: { id: toId(id), is_deleted: 0 } });
    if (!file) throw BizException.notFound('文件不存在');
    await this.assertFileAccess(user, file);
    await this.assertDownloadAllowed(user, file);
    return { url: await this.storage.getUrl(id) };
  }

  @Get('files/:id/download')
  @ApiOperation({ summary: '本地模式下载（生产走 MinIO 预签名）' })
  async download(@Param('id') id: string, @CurrentUser() user: UserContext, @Res() res: Response) {
    const file = await this.prisma.sys_file.findFirst({ where: { id: toId(id), is_deleted: 0 } });
    if (!file) throw BizException.notFound('文件不存在');
    await this.assertFileAccess(user, file);
    await this.assertDownloadAllowed(user, file);
    if (this.storage.mode === 'minio') {
      return res.redirect(await this.storage.getUrl(id));
    }
    const path = await this.storage.getLocalPath(file.object_key);
    if (!path) throw BizException.notFound('文件实体不存在');
    res.setHeader('Content-Type', file.mime ?? 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.original_name)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    return this.storage.streamLocal(file.object_key).pipe(res);
  }

  @Get('messages')
  @ApiOperation({ summary: '我的消息' })
  async messages(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    const receiverType = user.type === 'CUSTOMER' ? 'CUSTOMER' : 'INTERNAL';
    const where = { receiver_type: receiverType, receiver_id: BigInt(user.userId) };
    const [total, rows] = await Promise.all([
      this.prisma.sys_message.count({ where }),
      this.prisma.sys_message.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(
      rows.map((r) => ({
        id: r.id.toString(),
        title: r.title,
        content: r.content,
        isRead: r.is_read === 1,
        bizType: r.biz_type,
        bizId: r.biz_id?.toString() ?? null,
        createdAt: r.created_at,
      })),
      total,
      query,
    );
  }

  @Post('messages/:id/read')
  @ApiOperation({ summary: '标记已读' })
  async read(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const row = await this.prisma.sys_message.findFirst({
      where: { id: toId(id), receiver_type: user.type === 'CUSTOMER' ? 'CUSTOMER' : 'INTERNAL', receiver_id: BigInt(user.userId) },
    });
    if (!row) throw BizException.notFound('消息不存在');
    await this.prisma.sys_message.update({ where: { id: row.id }, data: { is_read: 1, read_at: new Date() } });
    return { id: id, read: true };
  }
}
