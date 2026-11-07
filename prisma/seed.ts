import "dotenv/config";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/passwords";

const users = [
  { email: "admin@seed.local", name: "平台管理员（Seed）", password: "SeedAdmin#2026", platformRole: "PLATFORM_ADMIN" as const },
  { email: "lead@seed.local", name: "项目负责人（Seed）", password: "SeedLead#2026", platformRole: "USER" as const },
  { email: "member@seed.local", name: "项目成员（Seed）", password: "SeedMember#2026", platformRole: "USER" as const },
  { email: "guest@seed.local", name: "无项目用户（Seed）", password: "SeedGuest#2026", platformRole: "USER" as const },
];

const healthSpec = {
  method: "GET",
  path: "/api/health",
  timeoutMs: 5000,
  assertions: [
    { type: "status", expect: 200 },
    { type: "jsonPath", path: "$.ok", expect: true },
  ],
};

const failingSpec = {
  method: "GET",
  path: "/api/health",
  timeoutMs: 5000,
  assertions: [{ type: "status", expect: 500 }],
};

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("缺少 DATABASE_URL");
  const accounts = new Map<string, { id: string }>();
  for (const user of users) {
    const saved = await prisma.user.upsert({
      where: { email: user.email },
      update: {
        name: user.name,
        passwordHash: await hashPassword(user.password),
        platformRole: user.platformRole,
        disabled: false,
        isSeed: true,
      },
      create: {
        email: user.email,
        name: user.name,
        passwordHash: await hashPassword(user.password),
        platformRole: user.platformRole,
        isSeed: true,
      },
    });
    accounts.set(user.email, saved);
  }

  const project = await prisma.project.upsert({
    where: { key: "SEED_DEMO" },
    update: { name: "演示项目（Seed）", description: "这是 seed 脚本创建的演示项目，可以删除后重新执行 seed。", isSeed: true },
    create: {
      key: "SEED_DEMO",
      name: "演示项目（Seed）",
      description: "这是 seed 脚本创建的演示项目，可以删除后重新执行 seed。",
      isSeed: true,
    },
  });

  await prisma.projectMember.upsert({
    where: { projectId_userId: { projectId: project.id, userId: accounts.get("admin@seed.local")!.id } },
    update: { role: "PROJECT_ADMIN" },
    create: { projectId: project.id, userId: accounts.get("admin@seed.local")!.id, role: "PROJECT_ADMIN" },
  });
  await prisma.projectMember.upsert({
    where: { projectId_userId: { projectId: project.id, userId: accounts.get("lead@seed.local")!.id } },
    update: { role: "PROJECT_ADMIN" },
    create: { projectId: project.id, userId: accounts.get("lead@seed.local")!.id, role: "PROJECT_ADMIN" },
  });
  await prisma.projectMember.upsert({
    where: { projectId_userId: { projectId: project.id, userId: accounts.get("member@seed.local")!.id } },
    update: { role: "MEMBER" },
    create: { projectId: project.id, userId: accounts.get("member@seed.local")!.id, role: "MEMBER" },
  });

  const baseUrl = process.env.SEED_BASE_URL || "http://127.0.0.1:3000";
  await prisma.environment.upsert({
    where: { projectId_name: { projectId: project.id, name: "本地平台（Seed）" } },
    update: { baseUrl, description: "Seed 环境，默认请求本平台健康检查。", variables: { token: "seed-demo-token" } },
    create: {
      projectId: project.id,
      name: "本地平台（Seed）",
      baseUrl,
      description: "Seed 环境，默认请求本平台健康检查。",
      variables: { token: "seed-demo-token" },
    },
  });

  const cases = [
    {
      code: "TC-0001",
      title: "健康检查返回成功（Seed）",
      module: "平台",
      type: "API" as const,
      priority: "P1" as const,
      status: "ACTIVE" as const,
      precondition: "平台服务已启动。",
      steps: "GET /api/health",
      expectedResult: "HTTP 200，且 ok 为 true。",
      apiSpec: healthSpec,
      maintainerId: accounts.get("member@seed.local")!.id,
    },
    {
      code: "TC-0002",
      title: "发布说明人工核对（Seed）",
      module: "发布",
      type: "MANUAL" as const,
      priority: "P2" as const,
      status: "ACTIVE" as const,
      precondition: "提测说明已填写。",
      steps: "核对版本号和变更说明。",
      expectedResult: "版本号与发布单一致。",
      apiSpec: null,
      maintainerId: accounts.get("lead@seed.local")!.id,
    },
    {
      code: "TC-0003",
      title: "故意失败的状态码断言（Seed）",
      module: "示例",
      type: "API" as const,
      priority: "P3" as const,
      status: "ACTIVE" as const,
      precondition: "用于演示失败结果，默认不放入提测单。",
      steps: "GET /api/health，并期望状态码 500。",
      expectedResult: "该用例预期失败。",
      apiSpec: failingSpec,
      maintainerId: accounts.get("member@seed.local")!.id,
    },
  ];

  const savedCases = [];
  for (const item of cases) {
    savedCases.push(await prisma.testCase.upsert({
      where: { projectId_code: { projectId: project.id, code: item.code } },
      update: item,
      create: { projectId: project.id, ...item },
    }));
  }

  const request = await prisma.testRequest.upsert({
    where: { projectId_code: { projectId: project.id, code: "TR-0001" } },
    update: {
      title: "演示提测（Seed）",
      version: "seed-1.0.0",
      changeNotes: "Seed 数据：包含一条会请求 /api/health 的接口用例，以及一条需要人工补录的手工用例。",
      ownerId: accounts.get("lead@seed.local")!.id,
      status: "SUBMITTED",
    },
    create: {
      projectId: project.id,
      code: "TR-0001",
      title: "演示提测（Seed）",
      version: "seed-1.0.0",
      changeNotes: "Seed 数据：包含一条会请求 /api/health 的接口用例，以及一条需要人工补录的手工用例。",
      ownerId: accounts.get("lead@seed.local")!.id,
      status: "SUBMITTED",
    },
  });
  await prisma.testRequestCase.deleteMany({ where: { testRequestId: request.id } });
  await prisma.testRequestCase.createMany({
    data: savedCases.filter((item) => item.code !== "TC-0003").map((item, sortOrder) => ({
      testRequestId: request.id,
      testCaseId: item.id,
      sortOrder,
    })),
  });

  console.log("Seed 完成。演示账号密码见 README，重复执行会重置这些 Seed 账号的密码。");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "seed 失败");
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
