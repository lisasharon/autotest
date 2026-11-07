import { handle } from "@/lib/http";
import { intEnv, oidcEnabled } from "@/lib/config";
import { prisma } from "@/lib/prisma";
import { requirePlatformAdmin } from "@/server/access";

export const GET = handle(async () => {
  await requirePlatformAdmin();
  let issuerHost = "";
  if (process.env.AUTH_OIDC_ISSUER) {
    try {
      issuerHost = new URL(process.env.AUTH_OIDC_ISSUER).host;
    } catch {
      issuerHost = "";
    }
  }
  const logs = await prisma.auditLog.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    include: { user: { select: { email: true, name: true } } },
  });
  return {
    item: {
      registration: "closed",
      oidcEnabled: oidcEnabled(),
      oidcIssuerHost: issuerHost,
      runnerMaxTimeoutMs: intEnv("RUNNER_MAX_TIMEOUT_MS", 60000),
      runDefaultTimeoutMs: intEnv("RUN_DEFAULT_TIMEOUT_MS", 300000),
      artifactDirConfigured: Boolean(process.env.ARTIFACT_DIR),
    },
    logs,
  };
});
