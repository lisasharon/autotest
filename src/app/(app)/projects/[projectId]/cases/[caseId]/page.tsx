"use client";

import { useParams } from "next/navigation";
import { CaseForm } from "@/components/case-form";

export default function EditCasePage() {
  const { projectId, caseId } = useParams<{ projectId: string; caseId: string }>();
  return <CaseForm projectId={projectId} caseId={caseId} />;
}
