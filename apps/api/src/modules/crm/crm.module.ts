import { Module, OnModuleInit } from '@nestjs/common';
import { CrmController } from './crm.controller';
import { CrmService } from './crm.service';
import { CustomerAdmitHook } from './hooks/customer-admit.hook';
import { HookRegistry } from '../engine/hook.registry';

@Module({
  controllers: [CrmController],
  providers: [CrmService, CustomerAdmitHook],
  exports: [CrmService],
})
export class CrmModule implements OnModuleInit {
  constructor(
    private readonly hooks: HookRegistry,
    private readonly admit: CustomerAdmitHook,
  ) {}

  onModuleInit() {
    this.hooks.register(this.admit);
  }
}
