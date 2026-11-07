export function assertTestDatabase() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("测试需要 DATABASE_URL");
  let name = "";
  try {
    name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  } catch {
    throw new Error("DATABASE_URL 无法解析");
  }
  if (!name.endsWith("_test")) {
    throw new Error(`测试拒绝连接数据库“${name}”。数据库名必须以 _test 结尾，避免清空开发数据。`);
  }
}
