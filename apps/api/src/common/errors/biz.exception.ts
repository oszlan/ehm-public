import { HttpException, HttpStatus } from '@nestjs/common';
import { ErrorCode } from './error-codes';

/**
 * 业务异常：携带业务错误码 + HTTP 状态码。
 * 全局异常过滤器会把它转换为统一响应体，不泄漏堆栈。
 */
export class BizException extends HttpException {
  constructor(
    public readonly code: number,
    message: string,
    status: HttpStatus = HttpStatus.OK,
    public readonly data: unknown = null,
  ) {
    super({ code, message, data }, status);
  }

  static param(message = '参数校验失败', data?: unknown) {
    return new BizException(ErrorCode.PARAM_INVALID, message, HttpStatus.BAD_REQUEST, data);
  }
  static forbidden(message = '无权限') {
    return new BizException(ErrorCode.NO_PERMISSION, message, HttpStatus.FORBIDDEN);
  }
  static notFound(message = '数据不存在') {
    return new BizException(ErrorCode.NOT_FOUND, message, HttpStatus.NOT_FOUND);
  }
  static status(message = '当前状态不允许该操作') {
    return new BizException(ErrorCode.STATUS_NOT_ALLOWED, message);
  }
}
