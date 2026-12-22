export interface ParseArgsSpec<TBoolean extends string = string, TValue extends string = string> {
  booleanFlags?: readonly TBoolean[];
  valueFlags?: readonly TValue[];
}

export interface ParsedArgs<TBoolean extends string = string, TValue extends string = string> {
  help: boolean;
  flags: Record<TBoolean, boolean>;
  values: Partial<Record<TValue, string>>;
}

function splitFlagToken(arg: string): { name: string; inlineValue?: string } {
  const eqIndex = arg.indexOf('=');
  if (eqIndex === -1) return { name: arg };
  return { name: arg.slice(0, eqIndex), inlineValue: arg.slice(eqIndex + 1) };
}

/**
 * 轻量零依赖参数解析器（仅供 @app/pr-review 三个子命令共用）。
 * - 支持 `--help` / `-h` 零副作用返回 `help: true`
 * - 严格拒绝未知 `--*` / `-*` 标志位、多余位置参数、重复赋值与缺值/空值
 * - 不会因某个值等于 `--yes` 等布尔标志而误判
 */
export function parseArgs<
  const TBoolean extends string = never,
  const TValue extends string = never,
>(args: readonly string[], spec: ParseArgsSpec<TBoolean, TValue>): ParsedArgs<TBoolean, TValue> {
  const booleanSet = new Set<string>(spec.booleanFlags ?? []);
  const valueSet = new Set<string>(spec.valueFlags ?? []);

  const flags = {} as Record<TBoolean, boolean>;
  for (const flag of booleanSet) {
    flags[flag as TBoolean] = false;
  }
  const values: Partial<Record<TValue, string>> = {};
  const seen = new Set<string>();
  let help = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (!arg.startsWith('-') || arg === '-') {
      throw new Error(`不支持的位置参数: ${arg}`);
    }

    const { name, inlineValue } = splitFlagToken(arg);

    if (name === '--help' || name === '-h') {
      if (inlineValue !== undefined) {
        throw new Error(`参数 ${name} 不接受值`);
      }
      help = true;
      continue;
    }

    if (booleanSet.has(name)) {
      if (inlineValue !== undefined) {
        throw new Error(`参数 ${name} 不接受值`);
      }
      if (seen.has(name)) {
        throw new Error(`重复参数: ${name}`);
      }
      seen.add(name);
      flags[name as TBoolean] = true;
      continue;
    }

    if (valueSet.has(name)) {
      if (seen.has(name)) {
        throw new Error(`重复参数: ${name}`);
      }
      let value: string;
      if (inlineValue !== undefined) {
        value = inlineValue;
      } else {
        const next = args[i + 1];
        if (next === undefined || next.startsWith('-')) {
          throw new Error(`${name} 需要提供值`);
        }
        value = next;
        i++;
      }
      if (value.trim().length === 0) {
        throw new Error(`${name} 不能为空`);
      }
      seen.add(name);
      values[name as TValue] = value;
      continue;
    }

    throw new Error(`未知参数: ${name}`);
  }

  return { help, flags, values };
}
