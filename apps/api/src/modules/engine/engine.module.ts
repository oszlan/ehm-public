import { Global, Module, OnModuleInit } from '@nestjs/common';
import { HookRegistry } from './hook.registry';
import { AssigneeResolver } from './assignee.resolver';
import { InstanceService } from './instance.service';
import { TaskService } from './task.service';
import { EngineScheduler } from './engine.scheduler';
import { EngineSchemaController } from './engine-schema.controller';
import { EngineBillController } from './engine-bill.controller';
import { SendMessageHook } from './hooks/send-message.hook';
import { FlowSimulator } from './flow.simulator';

@Global()
@Module({
  controllers: [EngineSchemaController, EngineBillController],
  providers: [HookRegistry, AssigneeResolver, InstanceService, TaskService, EngineScheduler, SendMessageHook, FlowSimulator],
  exports: [HookRegistry, InstanceService, TaskService, AssigneeResolver, FlowSimulator],
})
export class EngineModule implements OnModuleInit {
  constructor(
    private readonly hooks: HookRegistry,
    private readonly sendMessage: SendMessageHook,
  ) {}

  onModuleInit() {
    this.hooks.register(this.sendMessage);
  }
}
