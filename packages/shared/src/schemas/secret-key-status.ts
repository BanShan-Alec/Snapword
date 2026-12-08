import { z } from 'zod';

/**
 * 脱敏密钥状态（ADR-0007 / ADR-0011）：
 * 渲染进程只能看到该结构，明文与密文永不离开主进程。
 * - `configured`：该槽位是否已有可用凭据（环境变量或本机安全存储）；
 * - `masked`：脱敏展示串（如 `sk-****7890`）；
 * - `source`：凭据来源（env > saved > unset）。
 */
export const secretKeySourceSchema = z.enum(['saved', 'env', 'unset']);
export type SecretKeySource = z.infer<typeof secretKeySourceSchema>;

export const secretKeyStatusSchema = z.object({
  configured: z.boolean().default(false),
  masked: z.string().default(''),
  source: secretKeySourceSchema.default('unset'),
});
export type SecretKeyStatus = z.infer<typeof secretKeyStatusSchema>;
