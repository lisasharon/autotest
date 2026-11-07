CREATE TABLE "AnalysisSnapshot" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AnalysisSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AnalysisSnapshot_projectId_createdAt_idx" ON "AnalysisSnapshot"("projectId", "createdAt");
CREATE INDEX "AnalysisSnapshot_createdById_idx" ON "AnalysisSnapshot"("createdById");

ALTER TABLE "AnalysisSnapshot" ADD CONSTRAINT "AnalysisSnapshot_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AnalysisSnapshot" ADD CONSTRAINT "AnalysisSnapshot_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
