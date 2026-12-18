import type { NextFunction, Request, Response } from 'express';
import { Injectable } from '@nestjs/common';
import { MetricsService } from './metrics.service';

/** 路由标签：去掉路径中的数字/UUID 段，避免指标基数膨胀；方法由调用方拼接。 */
function routeLabel(req: Request): string {
  const base = (req.route?.path ?? (req.path || '/')).replace(/\:\w+/g, ':id');
  return base.replace(/\/\d+/g, '/:id').replace(/\/[0-9a-f]{16,}/gi, '/:id');
}

@Injectable()
export class MetricsMiddleware {
  constructor(private readonly metrics: MetricsService) {}

  use(req: Request, res: Response, next: NextFunction) {
    const start = Date.now();
    res.on('finish', () => {
      this.metrics.record(req.method, routeLabel(req), res.statusCode, Date.now() - start);
    });
    next();
  }
}

export function metricsMiddleware(metrics: MetricsService) {
  const mw = new MetricsMiddleware(metrics);
  return (req: Request, res: Response, next: NextFunction) => mw.use(req, res, next);
}
