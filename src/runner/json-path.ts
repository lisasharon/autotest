export type JsonRead = { ok: true; value: unknown } | { ok: false; error: string };

const token =
  /(\.([A-Za-z_][A-Za-z0-9_]*)|\[(\d+)\]|\["((?:\\.|[^"\\])*)"\]|\['((?:\\.|[^'\\])*)'\])/y;

export function readJsonPath(data: unknown, path: string): JsonRead {
  if (!path.startsWith("$")) return { ok: false, error: "JSON 路径必须以 $ 开头" };
  let current = data;
  const rest = path.slice(1);
  let index = 0;
  if (!rest) return { ok: true, value: data };
  while (index < rest.length) {
    token.lastIndex = index;
    const match = token.exec(rest);
    if (!match) return { ok: false, error: "JSON 路径不合法" };
    index = token.lastIndex;
    const field = match[2];
    const arrayIndex = match[3];
    const quoted = match[4] ?? match[5];
    if (field !== undefined || quoted !== undefined) {
      const key = field ?? quoted.replace(/\\(["'])/g, "$1");
      if (!current || typeof current !== "object" || Array.isArray(current)) {
        return { ok: false, error: `路径 ${path} 无法继续读取` };
      }
      if (!Object.prototype.hasOwnProperty.call(current, key)) {
        return { ok: false, error: `路径 ${path} 不存在` };
      }
      current = (current as Record<string, unknown>)[key];
    } else {
      if (!Array.isArray(current)) return { ok: false, error: `路径 ${path} 不是数组` };
      const position = Number(arrayIndex);
      if (position >= current.length) return { ok: false, error: `路径 ${path} 下标越界` };
      current = current[position];
    }
  }
  return { ok: true, value: current };
}

export function valuesEqual(actual: unknown, expected: unknown) {
  return Object.is(actual, expected);
}
