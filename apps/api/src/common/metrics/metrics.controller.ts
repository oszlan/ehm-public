import { Controller, Get } from '@nestjs/common';
import { Public } from '../decorators/auth.decorators';
import { MetricsService } from './metrics.service';

@Controller('metrics')
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Public()
  @Get()
  snapshot() {
    return this.metrics.snapshot();
  }
}
