/**
 * 受限表达式引擎：表单校验、流程条件分支共用。
 * 支持：字段引用 a.b、数字、字符串、布尔、+ - * / %、比较、&& || !、三元、括号。
 * 禁止：函数调用、赋值、原型访问。任何非法语法直接抛错。
 */

export class ExpressionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExpressionError'
  }
}

type TokenType = 'num' | 'str' | 'ref' | 'op' | 'lparen' | 'rparen' | 'question' | 'colon' | 'eof'

interface Token {
  type: TokenType
  value: string
  pos: number
}

const OPERATORS = ['>=', '<=', '==', '!=', '&&', '||', '+', '-', '*', '/', '%', '>', '<', '!']
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor'])

export function tokenize(input: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  while (i < input.length) {
    const ch = input[i] as string
    if (/\s/.test(ch)) {
      i += 1
      continue
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen', value: ch, pos: i })
      i += 1
      continue
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen', value: ch, pos: i })
      i += 1
      continue
    }
    if (ch === '?') {
      tokens.push({ type: 'question', value: ch, pos: i })
      i += 1
      continue
    }
    if (ch === ':') {
      tokens.push({ type: 'colon', value: ch, pos: i })
      i += 1
      continue
    }
    if (ch === '"' || ch === "'") {
      const quote = ch
      let j = i + 1
      let value = ''
      while (j < input.length && input[j] !== quote) {
        const c = input[j] as string
        if (c === '\\') {
          const next = input[j + 1]
          if (next === undefined) throw new ExpressionError(`字符串未闭合，位置 ${i}`)
          value += next === 'n' ? '\n' : next === 't' ? '\t' : next
          j += 2
          continue
        }
        value += c
        j += 1
      }
      if (j >= input.length) throw new ExpressionError(`字符串未闭合，位置 ${i}`)
      tokens.push({ type: 'str', value, pos: i })
      i = j + 1
      continue
    }
    if (/[0-9]/.test(ch)) {
      const match = /^\d+(\.\d+)?/.exec(input.slice(i))
      if (!match) throw new ExpressionError(`数字格式错误，位置 ${i}`)
      tokens.push({ type: 'num', value: match[0], pos: i })
      i += match[0].length
      continue
    }
    const refMatch = /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*/.exec(input.slice(i))
    if (refMatch) {
      tokens.push({ type: 'ref', value: refMatch[0], pos: i })
      i += refMatch[0].length
      continue
    }
    const op = OPERATORS.find((o) => input.startsWith(o, i))
    if (op) {
      tokens.push({ type: 'op', value: op, pos: i })
      i += op.length
      continue
    }
    throw new ExpressionError(`非法字符 "${ch}"，位置 ${i}`)
  }
  tokens.push({ type: 'eof', value: '', pos: input.length })
  return tokens
}

export type AstNode =
  | { kind: 'num'; value: number }
  | { kind: 'str'; value: string }
  | { kind: 'bool'; value: boolean }
  | { kind: 'nil' }
  | { kind: 'ref'; path: string }
  | { kind: 'unary'; op: '!' | '-'; operand: AstNode }
  | { kind: 'binary'; op: string; left: AstNode; right: AstNode }
  | { kind: 'cond'; test: AstNode; consequent: AstNode; alternate: AstNode }

class Parser {
  private index = 0

  constructor(private readonly tokens: Token[]) {}

  parse(): AstNode {
    const node = this.parseTernary()
    const next = this.peek()
    if (next.type !== 'eof') throw new ExpressionError(`多余的内容 "${next.value}"，位置 ${next.pos}`)
    return node
  }

  private peek(): Token {
    return this.tokens[this.index] as Token
  }

  private next(): Token {
    const token = this.tokens[this.index] as Token
    this.index += 1
    return token
  }

  private matchOp(...ops: string[]): string | null {
    const token = this.peek()
    if (token.type === 'op' && ops.includes(token.value)) {
      this.index += 1
      return token.value
    }
    return null
  }

  private expect(type: TokenType, value?: string): Token {
    const token = this.peek()
    if (token.type !== type || (value !== undefined && token.value !== value)) {
      throw new ExpressionError(`期望 "${value ?? type}"，实际 "${token.value || '结束'}"，位置 ${token.pos}`)
    }
    return this.next()
  }

  private parseTernary(): AstNode {
    const test = this.parseOr()
    if (this.peek().type === 'question') {
      this.next()
      const consequent = this.parseTernary()
      this.expect('colon')
      const alternate = this.parseTernary()
      return { kind: 'cond', test, consequent, alternate }
    }
    return test
  }

  private parseOr(): AstNode {
    let left = this.parseAnd()
    while (this.matchOp('||')) {
      left = { kind: 'binary', op: '||', left, right: this.parseAnd() }
    }
    return left
  }

  private parseAnd(): AstNode {
    let left = this.parseEquality()
    while (this.matchOp('&&')) {
      left = { kind: 'binary', op: '&&', left, right: this.parseEquality() }
    }
    return left
  }

  private parseEquality(): AstNode {
    let left = this.parseRelational()
    let op = this.matchOp('==', '!=')
    while (op) {
      left = { kind: 'binary', op, left, right: this.parseRelational() }
      op = this.matchOp('==', '!=')
    }
    return left
  }

  private parseRelational(): AstNode {
    let left = this.parseAdditive()
    let op = this.matchOp('>', '>=', '<', '<=')
    while (op) {
      left = { kind: 'binary', op, left, right: this.parseAdditive() }
      op = this.matchOp('>', '>=', '<', '<=')
    }
    return left
  }

  private parseAdditive(): AstNode {
    let left = this.parseMultiplicative()
    let op = this.matchOp('+', '-')
    while (op) {
      left = { kind: 'binary', op, left, right: this.parseMultiplicative() }
      op = this.matchOp('+', '-')
    }
    return left
  }

  private parseMultiplicative(): AstNode {
    let left = this.parseUnary()
    let op = this.matchOp('*', '/', '%')
    while (op) {
      left = { kind: 'binary', op, left, right: this.parseUnary() }
      op = this.matchOp('*', '/', '%')
    }
    return left
  }

  private parseUnary(): AstNode {
    const op = this.matchOp('!', '-')
    if (op) {
      return { kind: 'unary', op: op as '!' | '-', operand: this.parseUnary() }
    }
    return this.parsePrimary()
  }

  private parsePrimary(): AstNode {
    const token = this.peek()
    if (token.type === 'num') {
      this.next()
      return { kind: 'num', value: Number(token.value) }
    }
    if (token.type === 'str') {
      this.next()
      return { kind: 'str', value: token.value }
    }
    if (token.type === 'lparen') {
      this.next()
      const node = this.parseTernary()
      this.expect('rparen')
      return node
    }
    if (token.type === 'ref') {
      this.next()
      if (token.value === 'true') return { kind: 'bool', value: true }
      if (token.value === 'false') return { kind: 'bool', value: false }
      if (token.value === 'null') return { kind: 'nil' }
      if (token.value.includes('.')) {
        for (const seg of token.value.split('.')) {
          if (FORBIDDEN_SEGMENTS.has(seg)) throw new ExpressionError(`不允许访问 "${seg}"`)
        }
      } else if (FORBIDDEN_SEGMENTS.has(token.value)) {
        throw new ExpressionError(`不允许访问 "${token.value}"`)
      }
      if (this.peek().type === 'lparen') {
        throw new ExpressionError(`不允许函数调用，位置 ${token.pos}`)
      }
      return { kind: 'ref', path: token.value }
    }
    throw new ExpressionError(`无法解析的内容 "${token.value || '结束'}"，位置 ${token.pos}`)
  }
}

const astCache = new Map<string, AstNode>()

export function parse(expression: string): AstNode {
  const cached = astCache.get(expression)
  if (cached) return cached
  if (!expression || !expression.trim()) throw new ExpressionError('表达式为空')
  const ast = new Parser(tokenize(expression)).parse()
  astCache.set(expression, ast)
  return ast
}

export function collectRefs(node: AstNode, acc: string[] = []): string[] {
  switch (node.kind) {
    case 'ref':
      if (!acc.includes(node.path)) acc.push(node.path)
      break
    case 'unary':
      collectRefs(node.operand, acc)
      break
    case 'binary':
      collectRefs(node.left, acc)
      collectRefs(node.right, acc)
      break
    case 'cond':
      collectRefs(node.test, acc)
      collectRefs(node.consequent, acc)
      collectRefs(node.alternate, acc)
      break
    default:
      break
  }
  return acc
}

function resolvePath(context: Record<string, unknown>, path: string): unknown {
  let current: unknown = context
  for (const segment of path.split('.')) {
    if (current === null || current === undefined || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value)
    return Number.isFinite(n) ? n : null
  }
  if (typeof value === 'boolean') return value ? 1 : 0
  return null
}

function truthy(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0
  return Boolean(value)
}

export function evaluate(node: AstNode, context: Record<string, unknown>): unknown {
  switch (node.kind) {
    case 'num':
      return node.value
    case 'str':
      return node.value
    case 'bool':
      return node.value
    case 'nil':
      return null
    case 'ref': {
      const value = resolvePath(context, node.path)
      if (value === undefined) throw new ExpressionError(`字段不存在：${node.path}`)
      return value
    }
    case 'unary': {
      const value = evaluate(node.operand, context)
      if (node.op === '!') return !truthy(value)
      const n = toNumber(value)
      if (n === null) throw new ExpressionError('负号只能作用于数字')
      return -n
    }
    case 'cond':
      return truthy(evaluate(node.test, context))
        ? evaluate(node.consequent, context)
        : evaluate(node.alternate, context)
    case 'binary':
      return evaluateBinary(node, context)
    default:
      throw new ExpressionError('无法识别的表达式节点')
  }
}

function evaluateBinary(node: Extract<AstNode, { kind: 'binary' }>, context: Record<string, unknown>): unknown {
  if (node.op === '&&') {
    return truthy(evaluate(node.left, context)) ? truthy(evaluate(node.right, context)) : false
  }
  if (node.op === '||') {
    return truthy(evaluate(node.left, context)) ? true : truthy(evaluate(node.right, context))
  }
  const left = evaluate(node.left, context)
  const right = evaluate(node.right, context)
  if (node.op === '==') return compareEqual(left, right)
  if (node.op === '!=') return !compareEqual(left, right)
  const ln = toNumber(left)
  const rn = toNumber(right)
  if (ln === null || rn === null) {
    throw new ExpressionError(`运算符 ${node.op} 需要数字`)
  }
  switch (node.op) {
    case '>':
      return ln > rn
    case '>=':
      return ln >= rn
    case '<':
      return ln < rn
    case '<=':
      return ln <= rn
    case '+':
      return ln + rn
    case '-':
      return ln - rn
    case '*':
      return ln * rn
    case '/':
      if (rn === 0) throw new ExpressionError('除数不能为零')
      return ln / rn
    case '%':
      if (rn === 0) throw new ExpressionError('取余不能为零')
      return ln % rn
    default:
      throw new ExpressionError(`不支持的运算符 ${node.op}`)
  }
}

function compareEqual(left: unknown, right: unknown): boolean {
  const ln = toNumber(left)
  const rn = toNumber(right)
  if (ln !== null && rn !== null && !(typeof left === 'string' && typeof right === 'string')) {
    return ln === rn
  }
  return left === right
}

/** 求值，失败抛错。 */
export function evaluateExpression(expression: string, context: Record<string, unknown>): unknown {
  return evaluate(parse(expression), context)
}

/** 条件求值：任何异常（字段缺失、类型不符）一律视为 false，避免流程卡死。 */
export function evaluateCondition(expression: string, context: Record<string, unknown>): boolean {
  try {
    return truthy(evaluateExpression(expression, context))
  } catch {
    return false
  }
}

export interface ExpressionValidation {
  ok: boolean
  message?: string
  refs: string[]
}

export function validateExpression(expression: string): ExpressionValidation {
  try {
    const ast = parse(expression)
    return { ok: true, refs: collectRefs(ast) }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '表达式非法', refs: [] }
  }
}
