import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, MaxLength, Min, ValidateNested } from 'class-validator';
import { IsDateStr, IsDateTimeStr, IsEnumOf, IsId, IsIdArray, IsMoney } from '../../common/dto/validators';

export const RENT_TYPES = ['MONTH', 'DAY', 'HOUR', 'SHIFT', 'VOLUME', 'TON_KM'] as const;
/** 订单级结算方式：赊销（占授信）/ 预付 / 现结（D-370） */
export const SETTLE_MODES = ['CREDIT', 'PREPAY', 'CASH'] as const;
export const ADDON_PRICE_TYPES = ['FIXED', 'PER_MONTH', 'PER_DAY', 'PER_HOUR', 'PER_SHIFT', 'PER_LITER', 'PER_KM', 'PER_QTY'] as const;
export const CHANGE_TYPES = ['ADD_EQUIPMENT', 'REMOVE_EQUIPMENT', 'ADD_ADDON', 'REMOVE_ADDON', 'UPDATE_ADDON', 'DATE', 'PRICE', 'OTHER'] as const;

export class OrderItemDto {
  @IsId('设备 ID') equipmentId!: string;
  @IsEnumOf(RENT_TYPES) @IsOptional() rentType?: string;
  @IsMoney('设备单价') @IsOptional() unitPrice?: string;
  @IsDateStr('设备起租日') @IsOptional() startDate?: string;
  @IsDateStr('设备退租日') @IsOptional() endDate?: string;
  @IsId('操作手 ID', { optional: true }) @IsOptional() operatorId?: string;
  @IsOptional() @IsBoolean() operatorProvided?: boolean;
  @IsMoney('设备押金') @IsOptional() depositAmount?: string;
}

export class OrderAddonDto {
  @IsString() @MaxLength(24) @IsOptional() addonType?: string;
  @IsString() @MaxLength(128) @IsOptional() name?: string;
  @IsEnumOf(ADDON_PRICE_TYPES) @IsOptional() priceType?: string;
  @IsMoney('附加服务单价') @IsOptional() unitPrice?: string;
  @IsMoney('附加服务数量') @IsOptional() quantity?: string;
  @IsId('订单设备行 ID', { optional: true }) @IsOptional() orderEquipmentId?: string;
  @IsString() @MaxLength(16) @IsOptional() settleMode?: string;
  @IsMoney('成本') @IsOptional() costAmount?: string;
  @IsString() @MaxLength(200) @IsOptional() remark?: string;
}

export class ClauseDto {
  @IsString() @MaxLength(32) code!: string;
  @IsOptional() value?: unknown;
}

export class CreateOrderDto {
  @IsId('客户 ID') customerId!: string;
  @IsId('矿区 ID', { optional: true }) @IsOptional() siteId?: string;
  @IsString() @MaxLength(128) @IsOptional() siteName?: string;
  @IsString() @MaxLength(255) @IsOptional() siteAddress?: string;
  @IsId('合同 ID', { optional: true }) @IsOptional() contractId?: string;
  @IsId('组织 ID', { optional: true }) @IsOptional() orgId?: string;
  @IsEnumOf(RENT_TYPES) @IsOptional() rentType?: string;
  /** 结算方式：不传时按客户授信现状推断（已授信→赊销，否则→预付） */
  @IsEnumOf(SETTLE_MODES) @IsOptional() settleMode?: string;
  @IsDateStr('租赁开始日期') startDate!: string;
  @IsDateStr('租赁结束日期') endDate!: string;
  @IsMoney('押金') @IsOptional() depositAmount?: string;
  @IsMoney('暂定合同金额', { optional: true }) @IsOptional() estimatedAmount?: string;
  @IsId('条款模板 ID', { optional: true }) @IsOptional() templateId?: string;
  @IsId('归属业务员 ID', { optional: true }) @IsOptional() ownerUserId?: string;
  @IsOptional() @IsBoolean() submit?: boolean;
  @IsString() @MaxLength(500) @IsOptional() remark?: string;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50)
  @ValidateNested({ each: true }) @Type(() => OrderItemDto)
  items!: OrderItemDto[];

  @IsArray() @ArrayMaxSize(50) @IsOptional()
  @ValidateNested({ each: true }) @Type(() => OrderAddonDto)
  addons?: OrderAddonDto[];

  @IsArray() @ArrayMaxSize(50) @IsOptional()
  @ValidateNested({ each: true }) @Type(() => ClauseDto)
  clauses?: ClauseDto[];
}

export class UpdateOrderDto {
  @IsId('矿区 ID', { optional: true }) @IsOptional() siteId?: string;
  @IsString() @MaxLength(128) @IsOptional() siteName?: string;
  @IsString() @MaxLength(255) @IsOptional() siteAddress?: string;
  @IsMoney('暂定合同金额', { optional: true }) @IsOptional() estimatedAmount?: string;
  @IsDateStr('租赁开始日期', { optional: true }) @IsOptional() startDate?: string;
  @IsDateStr('租赁结束日期', { optional: true }) @IsOptional() endDate?: string;
  @IsMoney('押金') @IsOptional() depositAmount?: string;
  @IsEnumOf(SETTLE_MODES) @IsOptional() settleMode?: string;
  @IsString() @MaxLength(500) @IsOptional() remark?: string;
}

export class SignOrderDto {
  @IsDateStr('签约日期', { optional: true }) @IsOptional() signDate?: string;
  @IsId('合同模板 ID', { optional: true }) @IsOptional() templateId?: string;
  @IsId('合同附件 ID', { optional: true }) @IsOptional() fileId?: string;
  @IsId('安全生产管理协议附件 ID', { optional: true }) @IsOptional() safetyFileId?: string;
  @IsString() @MaxLength(500) @IsOptional() payTerms?: string;
  /** 押金为 0 时必须显式确认免押，避免客户提单草稿默认 0 直接签约放行 */
  @IsOptional() @IsBoolean() noDepositConfirmed?: boolean;
}

export class ChangeEquipmentDto {
  @IsId('设备 ID') equipmentId!: string;
  @IsEnumOf(RENT_TYPES) @IsOptional() rentType?: string;
  @IsMoney('设备单价') @IsOptional() unitPrice?: string;
  @IsDateStr('设备起租日', { optional: true }) @IsOptional() startDate?: string;
  @IsDateStr('设备退租日', { optional: true }) @IsOptional() endDate?: string;
  @IsId('操作手 ID', { optional: true }) @IsOptional() operatorId?: string;
  @IsOptional() @IsBoolean() operatorProvided?: boolean;
  @IsMoney('设备押金') @IsOptional() depositAmount?: string;
}

export class ChangeAddonDto {
  @IsId('订单服务行 ID', { optional: true }) @IsOptional() id?: string;
  @IsString() @MaxLength(24) @IsOptional() addonType?: string;
  @IsString() @MaxLength(128) @IsOptional() name?: string;
  @IsEnumOf(ADDON_PRICE_TYPES) @IsOptional() priceType?: string;
  @IsMoney('服务单价') @IsOptional() unitPrice?: string;
  @IsMoney('服务数量') @IsOptional() quantity?: string;
  @IsId('订单设备行 ID', { optional: true }) @IsOptional() orderEquipmentId?: string;
  @IsString() @MaxLength(16) @IsOptional() settleMode?: string;
  @IsMoney('成本') @IsOptional() costAmount?: string;
}

/** 变更内容：白名单字段。订单状态与订单总额不允许由发起人指定，由系统按计价规则重算。 */
export class ChangeContentDto {
  @IsDateStr('租赁开始日期', { optional: true }) @IsOptional() startDate?: string;
  @IsDateStr('租赁结束日期', { optional: true }) @IsOptional() endDate?: string;
  @IsMoney('押金') @IsOptional() depositAmount?: string;

  @IsArray() @ArrayMaxSize(50) @IsOptional()
  @ValidateNested({ each: true }) @Type(() => ChangeEquipmentDto)
  addEquipments?: ChangeEquipmentDto[];

  @IsArray() @ArrayMaxSize(50) @IsOptional() @IsIdArray('订单设备行 ID') removeEquipmentIds?: string[];

  @IsArray() @ArrayMaxSize(50) @IsOptional()
  @ValidateNested({ each: true }) @Type(() => ChangeAddonDto)
  addAddons?: ChangeAddonDto[];

  @IsArray() @ArrayMaxSize(50) @IsOptional() @IsIdArray('订单服务行 ID') removeAddonIds?: string[];

  @IsArray() @ArrayMaxSize(50) @IsOptional()
  @ValidateNested({ each: true }) @Type(() => ChangeAddonDto)
  updateAddons?: ChangeAddonDto[];
}

export class ChangeOrderDto {
  @IsEnumOf(CHANGE_TYPES) @IsOptional() changeType?: string;
  @IsObject() @ValidateNested() @Type(() => ChangeContentDto)
  after!: ChangeContentDto;
  /** 变更金额差（仅记录审批时的参考差额，订单总额仍由系统重算；留空则系统自动计算） */
  @IsMoney('变更金额', { optional: true, allowNegative: true }) @IsOptional() amountDelta?: string;
  @IsDateStr('生效日期') effectiveDate!: string;
  @IsString() @MaxLength(500) reason!: string;
}

export class AcceptOrderDto {
  @IsEnumOf(['IN', 'OUT']) acceptType!: string;
  @IsId('订单设备行 ID') orderEquipmentId!: string;
  @IsDateTimeStr('验收时间', { optional: true }) @IsOptional() acceptAt?: string;
  /** 验收检查项（结构由验收表单定义），只做对象/数组与大小校验 */
  @IsObject() @IsOptional() checkItems?: Record<string, unknown>;
  @IsMoney('进场小时表读数', { optional: true }) @IsOptional() hourMeter?: string;
  @IsMoney('油量', { optional: true }) @IsOptional() fuelLevel?: string;
  @IsArray() @ArrayMaxSize(20) @IsOptional() @IsIdArray('照片文件 ID') photoIds?: string[];
  @IsId('签字文件 ID', { optional: true }) @IsOptional() signatureFileId?: string;
  @IsEnumOf(['PASS', 'FAIL']) @IsOptional() result?: string;
  @IsString() @MaxLength(500) @IsOptional() issueDesc?: string;
  @IsString() @MaxLength(500) @IsOptional() remark?: string;
}

export { IsInt, Min };
