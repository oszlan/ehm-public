import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { ErrorCode } from '../errors/error-codes';
import { BizException } from '../errors/biz.exception';

/** 统一响应体：{ code, message, data, traceId }（docs/00 3.1） */
@Catch()
export class AllExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exception');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { traceId?: string }>();
    const traceId = req.traceId ?? '-';

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: number = ErrorCode.PARAM_INVALID;
    let message = '服务器内部错误';
    let data: unknown = null;

    if (exception instanceof BizException) {
      status = exception.getStatus();
      const body = exception.getResponse() as { code: number; message: string; data: unknown };
      code = body.code;
      message = body.message;
      data = body.data;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (status === HttpStatus.UNAUTHORIZED) code = ErrorCode.UNAUTHORIZED;
      else if (status === HttpStatus.FORBIDDEN) code = ErrorCode.NO_PERMISSION;
      else if (status === HttpStatus.NOT_FOUND) code = ErrorCode.NOT_FOUND;
      else code = ErrorCode.PARAM_INVALID;
      if (typeof body === 'string') message = body;
      else {
        const b = body as { message?: string | string[]; error?: string };
        message = Array.isArray(b.message) ? b.message.join('；') : (b.message ?? b.error ?? message);
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        status = HttpStatus.CONFLICT;
        code = ErrorCode.DUPLICATE_DATA;
        message = '数据重复：唯一字段已存在，请检查编号、手机号、统一社会信用代码或设备序列号';
      } else if (exception.code === 'P2003') {
        status = HttpStatus.CONFLICT;
        code = ErrorCode.STATUS_NOT_ALLOWED;
        message = '该数据仍被其他业务引用，不能删除或变更';
      } else if (exception.code === 'P2025') {
        status = HttpStatus.NOT_FOUND;
        code = ErrorCode.NOT_FOUND;
        message = '数据不存在或已被删除';
      } else {
        this.logger.error(`[${traceId}] Prisma ${exception.code}: ${exception.message}`);
      }
    } else if (exception instanceof Error) {
      this.logger.error(`[${traceId}] ${exception.message}`, exception.stack);
      message = process.env.NODE_ENV === 'production' ? '服务器内部错误' : exception.message;
    }

    // 5xx 统一返回 500，避免泄漏内部实现
    if (status >= 500) {
      status = HttpStatus.INTERNAL_SERVER_ERROR;
      message = '服务器内部错误';
    }
    res.status(status).json({ code, message, data, traceId });
  }
}
