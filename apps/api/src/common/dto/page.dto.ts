import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

/** 统一分页入参（docs/00 3.3）：page 从 1 开始，pageSize 最大 200 */
export class PageQueryDto {
  @Type(() => Number)
  @IsInt({ message: 'page 必须为整数' })
  @Min(1, { message: 'page 最小为 1' })
  @IsOptional()
  page = 1;

  @Type(() => Number)
  @IsInt({ message: 'pageSize 必须为整数' })
  @Min(1, { message: 'pageSize 最小为 1' })
  @Max(200, { message: 'pageSize 最大为 200' })
  @IsOptional()
  pageSize = 20;

  @IsString()
  @IsOptional()
  keyword?: string;

  @IsString()
  @IsOptional()
  sortBy?: string;

  @IsString()
  @IsOptional()
  sortOrder?: 'asc' | 'desc';

  @IsString()
  @IsOptional()
  status?: string;

  @IsString()
  @IsOptional()
  orgId?: string;

  @IsString()
  @IsOptional()
  startDate?: string;

  @IsString()
  @IsOptional()
  endDate?: string;

  @IsString()
  @IsOptional()
  orderId?: string;

  get skip(): number {
    return (this.page - 1) * this.pageSize;
  }
}

export interface PageResult<T> {
  list: T[];
  total: number;
  page: number;
  pageSize: number;
}

export function pageResult<T>(list: T[], total: number, query: { page: number; pageSize: number }): PageResult<T> {
  return { list, total, page: query.page, pageSize: query.pageSize };
}

/** 排序白名单：只允许传入列名，避免注入 */
export function orderBy(
  sortBy: string | undefined,
  sortOrder: 'asc' | 'desc' | undefined,
  allowed: Record<string, string>,
  fallback: Record<string, 'asc' | 'desc'>,
): Record<string, 'asc' | 'desc'> {
  const col = sortBy ? allowed[sortBy] : undefined;
  if (!col) return fallback;
  return { [col]: sortOrder === 'desc' ? 'desc' : 'asc' };
}
