/** 流程/表单 JSON Schema 类型（docs/04 第 2、3 节） */
export type NodeType =
  | 'START'
  | 'END'
  | 'APPROVE'
  | 'HANDLE'
  | 'SIGN'
  | 'CC'
  | 'CONDITION'
  | 'PARALLEL_SPLIT'
  | 'PARALLEL_JOIN'
  | 'SUBPROCESS'
  | 'DELAY'
  | 'WRITEBACK';

export interface AssigneeConfig {
  type:
    | 'USER'
    | 'ROLE'
    | 'ORG_LEADER'
    | 'INITIATOR_LEADER'
    | 'ORDER_OWNER'
    | 'FIELD_USER'
    | 'CUSTOMER_ADMIN'
    | 'CUSTOMER_CONTACT'
    | 'EQUIPMENT_MANAGER';
  userIds?: string[];
  code?: string;
  field?: string;
}

export interface FlowNode {
  key: string;
  type: NodeType;
  name: string;
  assignee?: AssigneeConfig;
  multi?: { mode: 'SINGLE' | 'ALL' | 'SEQUENTIAL' };
  timeout?: { hours: number; action: 'REMIND' | 'AUTO_PASS' | 'ESCALATE' };
  joinKey?: string;
  flowCode?: string;
  duration?: number;
  /** 设计器坐标，仅前端使用 */
  x?: number;
  y?: number;
}

export interface FlowEdge {
  from: string;
  to: string;
  condition?: string;
  priority?: number;
  isDefault?: boolean;
}

export interface FlowSchema {
  code: string;
  name: string;
  version: number;
  nodes: FlowNode[];
  edges: FlowEdge[];
  settings?: {
    rejectTo?: 'START' | 'PREV';
    allowWithdraw?: boolean;
    allowTransfer?: boolean;
    allowAddSign?: boolean;
  };
}

export interface FormField {
  code: string;
  label: string;
  type: string;
  required?: boolean;
  props?: Record<string, unknown>;
  visibleOn?: string[];
  requiredOn?: string[];
}

export interface FormSchema {
  code: string;
  name: string;
  version: number;
  layout?: Record<string, unknown>;
  fields: FormField[];
  rules?: Array<{ type: string; expr: string; message: string; level: 'ERROR' | 'WARN' }>;
}

export interface ValidationIssue {
  level: 'ERROR' | 'WARN';
  nodeKey?: string;
  message: string;
}
