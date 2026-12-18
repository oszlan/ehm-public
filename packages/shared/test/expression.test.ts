import { describe, expect, it } from 'vitest'
import {
  ExpressionError,
  evaluateCondition,
  evaluateExpression,
  validateExpression
} from '../src/expression.js'

const ctx = {
  bill: { amount: '60000.00', initiatorType: 'CUSTOMER' },
  form: { days: 3, refundAmount: '30000.00', reason: '' },
  order: { depositBalance: '90000.00', rentType: 'MONTH' },
  customer: { level: 'A' }
}

describe('表达式引擎', () => {
  it('数字字符串可以参与比较（金额常见形态）', () => {
    expect(evaluateCondition('bill.amount > 50000', ctx)).toBe(true)
    expect(evaluateCondition('bill.amount <= 50000', ctx)).toBe(false)
  })

  it('支持算术、括号与三元', () => {
    expect(evaluateExpression('form.days * 8 + 4', ctx)).toBe(28)
    expect(evaluateExpression('(form.days + 2) * 2', ctx)).toBe(10)
    expect(evaluateExpression('bill.amount > 50000 ? "大额" : "小额"', ctx)).toBe('大额')
  })

  it('支持逻辑运算与取反', () => {
    expect(evaluateCondition('bill.amount > 50000 && customer.level == "A"', ctx)).toBe(true)
    expect(evaluateCondition('!(bill.amount > 50000)', ctx)).toBe(false)
    expect(evaluateCondition('bill.amount > 100000 || form.days == 3', ctx)).toBe(true)
  })

  it('字段缺失时条件返回 false，不抛错', () => {
    expect(evaluateCondition('form.notExist > 1', ctx)).toBe(false)
    expect(() => evaluateExpression('form.notExist > 1', ctx)).toThrow(ExpressionError)
  })

  it('拒绝函数调用与原型访问', () => {
    expect(validateExpression('alert(1)').ok).toBe(false)
    expect(validateExpression('a.constructor').ok).toBe(false)
    expect(validateExpression('a.__proto__').ok).toBe(false)
    expect(validateExpression('a = 1').ok).toBe(false)
  })

  it('拒绝非法字符与未闭合字符串', () => {
    expect(validateExpression('a @ 1').ok).toBe(false)
    expect(validateExpression('"abc').ok).toBe(false)
  })

  it('收集引用字段，供设计器校验', () => {
    const result = validateExpression('bill.amount > 5000 && order.rentType == "MONTH"')
    expect(result.ok).toBe(true)
    expect(result.refs).toEqual(['bill.amount', 'order.rentType'])
  })

  it('除零报错', () => {
    expect(() => evaluateExpression('form.days / 0', ctx)).toThrow(ExpressionError)
  })

  it('空表达式视为非法', () => {
    expect(validateExpression('   ').ok).toBe(false)
  })
})
