"use client";

import { useParams } from "next/navigation";
import { CaseForm } from "@/components/case-form";

export default function NewCasePage() {
  const { projectId } = useParams<{ projectId: string }>();
  return <CaseForm projectId={projectId} />;
}
