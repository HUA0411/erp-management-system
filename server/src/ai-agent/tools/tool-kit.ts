import { BusinessException } from '../../common/exceptions/business.exception';
import type { AgentTool, PreviewCard, ToolContext, ToolResult } from '../agent-tool';

/**
 * 工具定义的小型 DSL。
 *
 * 39 个工具原先各自手写 `{ name, description, schema, kind, requiredPermission, handler }`，
 * JSON Schema 的 `type/properties/additionalProperties` 和分页参数解析几乎逐字重复。
 * 这里把骨架收敛成函数，工具文件只保留「参数 + 业务逻辑」。
 */

export type PropType = 'string' | 'number' | 'boolean' | 'array' | 'object';

export interface PropSpec {
  type: PropType;
  description?: string;
  items?: Record<string, unknown>;
}

export interface ToolSpec {
  name: string;
  description: string;
  props?: Record<string, PropSpec>;
  required?: string[];
}

type Handler = (
  ctx: ToolContext,
  args: Record<string, unknown>,
  mode: 'propose' | 'execute',
) => Promise<ToolResult>;

function build(kind: 'read' | 'write', spec: ToolSpec, permission: string, handler: Handler): AgentTool {
  return {
    name: spec.name,
    description: spec.description,
    schema: {
      type: 'object',
      properties: spec.props ?? {},
      ...(spec.required?.length ? { required: spec.required } : {}),
      additionalProperties: false,
    },
    kind,
    requiredPermission: permission,
    handler,
  };
}

export const readTool = (spec: ToolSpec, permission: string, handler: Handler): AgentTool =>
  build('read', spec, permission, handler);

export const writeTool = (spec: ToolSpec, permission: string, handler: Handler): AgentTool =>
  build('write', spec, permission, handler);

// ============ 参数读取 ============

/** 必填字符串；缺失时抛出可读的业务异常 */
export function reqStr(args: Record<string, unknown>, key: string, label = key): string {
  const v = String(args[key] ?? '').trim();
  if (!v) throw new BusinessException(`${label}为必填`);
  return v;
}

/** 可选字符串：空串按「未传」处理，避免把 '' 写进库 */
export function optStr(args: Record<string, unknown>, key: string): string | undefined {
  const v = args[key];
  return typeof v === 'string' && v.trim() ? v : undefined;
}

/** 必填正整数 ID */
export function reqId(args: Record<string, unknown>, key: string, label = 'ID'): number {
  const n = Number(args[key]);
  if (!Number.isFinite(n) || n <= 0) throw new BusinessException(`${label}无效`);
  return n;
}

/** 可带上下限的数字参数 */
export function num(
  args: Record<string, unknown>,
  key: string,
  opts: { label?: string; min?: number; max?: number; fallback?: number } = {},
): number {
  const raw = args[key];
  const n = raw == null ? (opts.fallback ?? NaN) : Number(raw);
  if (!Number.isFinite(n)) throw new BusinessException(`${opts.label ?? key}无效`);
  if (opts.min != null && n < opts.min)
    throw new BusinessException(`${opts.label ?? key}不能小于 ${opts.min}`);
  if (opts.max != null && n > opts.max)
    throw new BusinessException(`${opts.label ?? key}不能大于 ${opts.max}`);
  return n;
}

/** 标准分页参数（schema 片段） */
export const pageProps = (defaultSize = 50, max = 100): Record<string, PropSpec> => ({
  page: { type: 'number', description: '页码，默认 1' },
  pageSize: { type: 'number', description: `每页条数，默认 ${defaultSize}，最大 ${max}` },
});

/** 解析分页参数并按上下限夹取 */
export function pageOf(
  args: Record<string, unknown>,
  defaultSize = 50,
  max = 100,
): { page: number; pageSize: number } {
  return {
    page: Math.max(Number(args.page) || 1, 1),
    pageSize: Math.min(Math.max(Number(args.pageSize) || defaultSize, 1), max),
  };
}

// ============ 结果构造 ============

export const data = (d: unknown): ToolResult => ({ type: 'data', data: d });

export const pageData = (page: { total: number; list: unknown[] }): ToolResult =>
  data({ count: page.total, items: page.list });

export const propose = (
  params: Record<string, unknown>,
  title: string,
  rows: PreviewCard['rows'],
): ToolResult => ({ type: 'propose', params, preview: { title, rows } });
