/**
 * JWT 密钥只从环境读取，禁止代码内默认值。
 * 生产要求 >= 32 字符；开发/测试同样要求显式配置，避免“弱密钥可伪造管理员”。
 */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET 未配置或长度不足 32 字符，拒绝启动');
  }
  return secret;
}
