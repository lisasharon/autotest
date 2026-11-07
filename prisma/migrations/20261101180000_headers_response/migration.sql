ALTER TABLE "Project" ADD COLUMN "defaultHeaders" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "Project" ADD COLUMN "requiredHeaders" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "Environment" ADD COLUMN "headers" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "CaseResult" ADD COLUMN "responseMeta" JSONB;

CREATE TABLE "HeaderProfile" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "headers" JSONB NOT NULL DEFAULT '{}',
  "required" JSONB NOT NULL DEFAULT '[]',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "HeaderProfile_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "HeaderProfile_projectId_name_key" ON "HeaderProfile"("projectId", "name");
CREATE INDEX "HeaderProfile_projectId_idx" ON "HeaderProfile"("projectId");

ALTER TABLE "HeaderProfile" ADD CONSTRAINT "HeaderProfile_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
