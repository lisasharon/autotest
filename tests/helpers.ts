import { prisma } from "@/lib/prisma";
import { hashPassword } from "@/lib/passwords";
import { assertTestDatabase } from "./database-guard";

export async function resetDatabase() {
  assertTestDatabase();
  await prisma.gameTeachingRecord.deleteMany();
  await prisma.gameCheckItem.deleteMany();
  await prisma.gameCheckTask.deleteMany();
  await prisma.gameParserRule.deleteMany();
  await prisma.loginGrant.deleteMany();
  await prisma.agentCaseFeedback.deleteMany();
  await prisma.projectKnowledge.deleteMany();
  await prisma.agentPromptSuggestion.deleteMany();
  await prisma.agentPromptVersion.deleteMany({ where: { version: { gt: 1 } } });
  await prisma.agentPromptVersion.updateMany({ where: { version: 1 }, data: { status: "PUBLISHED" } });
  await prisma.analysisSnapshot.deleteMany();
  await prisma.artifact.deleteMany();
  await prisma.caseResult.deleteMany();
  await prisma.testRun.deleteMany();
  await prisma.testRequestCase.deleteMany();
  await prisma.testRequest.deleteMany();
  await prisma.testCase.deleteMany();
  await prisma.discoveryFinding.deleteMany();
  await prisma.discoveryPage.deleteMany();
  await prisma.discoveryTask.deleteMany();
  await prisma.readCheckRun.deleteMany();
  await prisma.perfTask.deleteMany();
  await prisma.environment.deleteMany();
  await prisma.allowedBaseUrl.deleteMany();
  await prisma.projectMember.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.project.deleteMany();
  await prisma.user.deleteMany();
}

export async function createUser(input: {
  email: string;
  name: string;
  password?: string;
  platformRole?: "PLATFORM_ADMIN" | "USER";
  disabled?: boolean;
}) {
  return prisma.user.create({
    data: {
      email: input.email,
      name: input.name,
      passwordHash: input.password ? await hashPassword(input.password) : null,
      platformRole: input.platformRole ?? "USER",
      disabled: input.disabled ?? false,
    },
  });
}

export async function createProjectWithMember(userId: string, role: "PROJECT_ADMIN" | "MEMBER" = "MEMBER", key = "ALPHA") {
  return prisma.project.create({
    data: {
      key,
      name: key,
      members: { create: { userId, role } },
    },
  });
}
