import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsNotEmpty, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { IsDateStr, IsDateTimeStr, IsEnumOf, IsId, IsIdArray, IsMoney } from '../../common/dto/validators';

export const REQUEST_TYPES = ['REPAIR', 'MAINTENANCE', 'PARTS', 'FUEL', 'OPERATOR', 'TRANSPORT'] as const;
export const BEARERS = ['CONTRACT', 'CUSTOMER', 'COMPANY', 'SHARED'] as const;

export class WorklogDto {
  @IsId('订单 ID') orderId!: string;
  @IsId('订单设备行 ID') orderEquipmentId!: string;
  @IsDateStr('业务日期', { optional: true }) @IsOptional() bizDate?: string;
  @IsMoney('工时') @IsOptional() hours?: string;
  @IsMoney('方量', { optional: true }) @IsOptional() volume?: string;
  @IsMoney('小时表读数', { optional: true }) @IsOptional() hourMeter?: string;
  @IsMoney('吨公里', { optional: true }) @IsOptional() tonKm?: string;
  @IsMoney('油耗（升）', { optional: true }) @IsOptional() fuelLiters?: string;
  @IsMoney('停机小时', { optional: true }) @IsOptional() stopHours?: string;
  @IsString() @MaxLength(500) @IsOptional() stopReason?: string;
  @IsString() @MaxLength(16) @IsOptional() source?: string;
  @IsString() @MaxLength(64) @IsOptional() clientRequestId?: string;
  @IsArray() @ArrayMaxSize(20) @IsOptional() @IsIdArray('照片文件 ID') photoIds?: string[];
  @IsOptional() @IsBoolean() isBackfill?: boolean;
  @IsString() @MaxLength(500) @IsOptional() remark?: string;
}

export class BatchWorklogDto {
  @IsArray() @ArrayMaxSize(200)
  @ValidateNested({ each: true }) @Type(() => WorklogDto)
  items!: WorklogDto[];
}

export class DisputeDto {
  @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

export class ResolveDto {
  @IsString() @IsNotEmpty() @MaxLength(500) result!: string;
  @IsBoolean() accept!: boolean;
}

export class ServiceRequestDto {
  @IsEnumOf(REQUEST_TYPES, { optional: true }) @IsOptional() requestType?: string;
  @IsId('订单 ID', { optional: true }) @IsOptional() orderId?: string;
  @IsId('订单设备行 ID', { optional: true }) @IsOptional() orderEquipmentId?: string;
  @IsId('设备 ID', { optional: true }) @IsOptional() equipmentId?: string;
  @IsId('客户 ID', { optional: true }) @IsOptional() customerId?: string;
  @IsString() @MaxLength(64) @IsOptional() requesterName?: string;
  @IsString() @MaxLength(32) @IsOptional() requesterPhone?: string;
  @IsString() @IsNotEmpty() @MaxLength(1000) content!: string;
  @IsString() @MaxLength(16) @IsOptional() urgency?: string;
  @IsDateTimeStr('期望时间', { optional: true }) @IsOptional() expectAt?: string;
  @IsArray() @ArrayMaxSize(20) @IsOptional() @IsIdArray('照片文件 ID') photoIds?: string[];
  @IsMoney('经度', { optional: true, allowNegative: true }) @IsOptional() lng?: string;
  @IsMoney('纬度', { optional: true, allowNegative: true }) @IsOptional() lat?: string;
  @IsMoney('预估金额') @IsOptional() amount?: string;
  @IsEnumOf(BEARERS, { optional: true }) @IsOptional() bearer?: string;
}

export class FinishServiceDto {
  @IsMoney('费用金额') @IsOptional() amount?: string;
  @IsMoney('成本金额') @IsOptional() costAmount?: string;
  @IsEnumOf(BEARERS, { optional: true }) @IsOptional() bearer?: string;
}
