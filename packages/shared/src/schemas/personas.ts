import { z } from 'zod';

/** 角色名称长度上限（数据契约真源，渲染侧表单与草稿校验均引用此值） */
export const PERSONA_NAME_MAX_LENGTH = 12;
/** 角色背景 Prompt 长度上限（同上，真源在此） */
export const PERSONA_PROMPT_MAX_LENGTH = 300;

export const savePersonaInputSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  name: z
    .string()
    .trim()
    .min(1, '角色名称不能为空')
    .max(PERSONA_NAME_MAX_LENGTH, `角色名称最多 ${PERSONA_NAME_MAX_LENGTH} 个字符`),
  prompt: z
    .string()
    .trim()
    .min(1, '角色描述不能为空')
    .max(PERSONA_PROMPT_MAX_LENGTH, `角色描述最多 ${PERSONA_PROMPT_MAX_LENGTH} 个字符`),
  sortOrder: z.number().int().min(0).max(9999).optional(),
});
export type SavePersonaInput = z.infer<typeof savePersonaInputSchema>;

export const deletePersonaInputSchema = z.object({
  id: z.string().min(1, '角色 ID 不能为空').max(64),
});
export type DeletePersonaInput = z.infer<typeof deletePersonaInputSchema>;

export const setDefaultPersonaInputSchema = z.object({
  id: z.string().min(1, '角色 ID 不能为空').max(64),
});
export type SetDefaultPersonaInput = z.infer<typeof setDefaultPersonaInputSchema>;

export interface PersonaDto {
  id: string;
  name: string;
  prompt: string;
  isSystem: boolean;
  isDefault: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  rev: number;
  deletedAt: string | null;
  originDevice: string;
}
