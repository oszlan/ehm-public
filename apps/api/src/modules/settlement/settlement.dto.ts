import { IsString, IsNotEmpty, IsOptional, MaxLength } from 'class-validator';
import { IsDateStr, IsDateTimeStr, IsDecimal, IsEnumOf, IsId, IsMoney } from '../../common/dto/validators';

export class PeriodDto {
  @IsId('订单 ID') orderId!: string;
  @IsDateStr('结算开始日期') periodStart!: string;
  @IsDateStr('结算结束日期') periodEnd!: string;
}

export class AdjustDto {
  @IsMoney('调整金额', { allowNegative: true }) adjustAmount!: string;
  @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

export class WriteoffDto {
  @IsId('应收单 ID', { optional: true }) @IsOptional() receivableId?: string;
  @IsMoney('核销金额') @IsOptional() amount?: string;
}

export class ReceiptDto {
  @IsId('客户 ID') customerId!: string;
  @IsMoney('收款金额') amount!: string;
  @IsId('订单 ID', { optional: true }) @IsOptional() orderId?: string;
  @IsString() @MaxLength(24) @IsOptional() payMethod?: string;
  @IsDateTimeStr('收款时间', { optional: true }) @IsOptional() payAt?: string;
  @IsId('凭证文件 ID', { optional: true }) @IsOptional() voucherFileId?: string;
  /** 客户端幂等键：移动端/前端重试必须携带同一值，服务端据此返回原单，避免重复登记收款。 */
  @IsString() @MaxLength(64) @IsOptional() clientRequestId?: string;
  @IsString() @MaxLength(500) @IsOptional() remark?: string;
}

export class DepositDto {
  @IsId('订单 ID') orderId!: string;
  @IsMoney('押金金额') amount!: string;
  @IsString() @MaxLength(24) @IsOptional() payMethod?: string;
  @IsDateTimeStr('收款时间', { optional: true }) @IsOptional() payAt?: string;
  @IsString() @MaxLength(500) @IsOptional() remark?: string;
}

export class RefundDto {
  @IsMoney('退款金额') @IsOptional() amount?: string;
  @IsString() @MaxLength(24) @IsOptional() payMethod?: string;
  @IsString() @MaxLength(128) @IsOptional() refundAccount?: string;
  @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
  @IsString() @MaxLength(500) @IsOptional() remark?: string;
}

export class OffsetDto {
  @IsId('应收单 ID') receivableId!: string;
}

export class InvoiceDto {
  @IsId('客户 ID') customerId!: string;
  @IsMoney('开票金额') amount!: string;
  @IsId('订单 ID', { optional: true }) @IsOptional() orderId?: string;
  @IsId('结算单 ID', { optional: true }) @IsOptional() settlementId?: string;
  @IsEnumOf(['BLUE', 'RED'], { optional: true }) @IsOptional() invoiceType?: string;
  @IsDecimal('税率', { optional: true, max: '1' }) @IsOptional() taxRate?: string;
  @IsString() @MaxLength(64) @IsOptional() invoiceNo?: string;
  @IsDateStr('开票日期', { optional: true }) @IsOptional() invoiceDate?: string;
  @IsId('发票文件 ID', { optional: true }) @IsOptional() fileId?: string;
  @IsString() @MaxLength(500) @IsOptional() remark?: string;
}

export class RedDto {
  @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

