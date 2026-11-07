import { redirect } from "next/navigation";
import { requireUser } from "@/server/access";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  if (user.platformRole !== "PLATFORM_ADMIN") {
    redirect("/");
  }
  return children;
}
