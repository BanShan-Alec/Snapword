import { z } from 'zod';

export const savePersonaInputSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  name: z.string().trim().min(1, '角色名称不能为空').max(12, '角色名称最多 12 个字符'),
  prompt: z.string().trim().min(1, '角色描述不能为空').max(300, '角色描述最多 300 个字符'),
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
