import { z } from 'zod';

export const showItemInFolderInputSchema = z.object({
  path: z.string().min(1, 'Path must not be empty'),
});

export type ShowItemInFolderInput = z.infer<typeof showItemInFolderInputSchema>;

// 协议白名单作为验证边界的纵深防御：主进程 assertAllowedExternalUrl 是最终门卫，
// 但本 schema 是 shared 层可复用公开契约，若未来出现「直接拿校验结果去调
// shell.openExternal」的消费方，协议约束不应只活在主进程实现里。
// 只认 http/https（小写形式；URL 规范中 scheme 大小写不敏感，故先 toLowerCase 再断言）
const HTTP_URL_PATTERN = /^https?:\/\/.+$/i;

export const openExternalInputSchema = z
  .string()
  .min(1, 'URL must be a non-empty string')
  .refine((value) => HTTP_URL_PATTERN.test(value.trim()), {
    message: 'Only http: and https: URLs are allowed',
  });

export type OpenExternalInput = z.infer<typeof openExternalInputSchema>;
