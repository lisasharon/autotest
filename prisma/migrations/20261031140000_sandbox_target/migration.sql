CREATE TYPE "TargetKind" AS ENUM ('LOCAL', 'SANDBOX', 'PRODUCTION');

ALTER TABLE "AllowedBaseUrl" ADD COLUMN "kind" "TargetKind" NOT NULL DEFAULT 'LOCAL';
ALTER TABLE "AllowedBaseUrl" ADD COLUMN "contractRef" TEXT NOT NULL DEFAULT '';
ALTER TABLE "AllowedBaseUrl" ADD COLUMN "maxConcurrency" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "AllowedBaseUrl" ADD COLUMN "minIntervalMs" INTEGER NOT NULL DEFAULT 1000;

CREATE INDEX "AllowedBaseUrl_kind_idx" ON "AllowedBaseUrl"("kind");

INSERT INTO "AllowedBaseUrl" ("id", "name", "baseUrl", "enabled", "kind", "contractRef", "maxConcurrency", "minIntervalMs", "createdAt", "updatedAt")
SELECT 'allowed-betbus-sandbox', 'Betbus 沙箱', 'https://betbus-web.71j6cw89o01y.com', false, 'SANDBOX', '', 1, 1000, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "AllowedBaseUrl" WHERE "baseUrl" = 'https://betbus-web.71j6cw89o01y.com'
);
