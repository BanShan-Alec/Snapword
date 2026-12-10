/**
 * 翻译角色草稿校验（Issue #81 / spec #74 §5 第 4 组）。
 *
 * 名称与背景 Prompt 的长度上限来自翻译角色数据契约（`personas` 表与提示词拼装），
 * 是**业务约束而不是 UI 装饰**：表单 `maxLength` 只拦一次输入，粘贴/程序化写入
 * 仍要经过这里判定，所以校验逻辑独立成纯函数并单独单测，禁止在组件里放宽。
 */

/** 角色名称上限（中文按字符计数） */
export const PERSONA_NAME_MAX_LENGTH = 12;
/** 角色背景 Prompt 上限 */
export const PERSONA_PROMPT_MAX_LENGTH = 300;

export type PersonaValidationErrorCode =
  | 'name_empty'
  | 'name_too_long'
  | 'prompt_empty'
  | 'prompt_too_long';

export interface PersonaDraft {
  name: string;
  prompt: string;
}

export interface PersonaValidationResult {
  valid: boolean;
  nameError?: PersonaValidationErrorCode;
  promptError?: PersonaValidationErrorCode;
}

/** 校验角色草稿；首尾空白不计入长度，两项都合法才算通过 */
export function validatePersonaDraft(draft: PersonaDraft): PersonaValidationResult {
  const trimmedName = draft.name.trim();
  const trimmedPrompt = draft.prompt.trim();

  let nameError: PersonaValidationErrorCode | undefined;
  let promptError: PersonaValidationErrorCode | undefined;

  if (trimmedName.length === 0) {
    nameError = 'name_empty';
  } else if (trimmedName.length > PERSONA_NAME_MAX_LENGTH) {
    nameError = 'name_too_long';
  }

  if (trimmedPrompt.length === 0) {
    promptError = 'prompt_empty';
  } else if (trimmedPrompt.length > PERSONA_PROMPT_MAX_LENGTH) {
    promptError = 'prompt_too_long';
  }

  return {
    valid: !nameError && !promptError,
    nameError,
    promptError,
  };
}
