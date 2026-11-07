import "dotenv/config";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/passwords";
import { passwordSchema } from "../src/lib/validators";

function arg(name: string) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : "";
}

const email = arg("email").trim().toLowerCase();
const name = arg("name").trim();
const password = arg("password");

if (!email || !name || !password) {
  console.error("用法: npm run admin:create -- --email admin@company.local --name 管理员 --password '至少10位且含字母数字'");
  process.exit(1);
}

const parsed = passwordSchema.safeParse(password);
if (!parsed.success) {
  console.error(parsed.error.issues[0]?.message || "密码不符合要求");
  process.exit(1);
}

const passwordHash = await hashPassword(password);
const user = await prisma.user.upsert({
  where: { email },
  update: { name, passwordHash, platformRole: "PLATFORM_ADMIN", disabled: false },
  create: { email, name, passwordHash, platformRole: "PLATFORM_ADMIN" },
});

console.log(`平台管理员已就绪: ${user.email}`);
await prisma.$disconnect();
