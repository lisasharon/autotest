import { redirect } from "next/navigation";
import { Shell } from "@/components/shell";
import { requireUser } from "@/server/access";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  let user;
  try {
    user = await requireUser();
  } catch {
    redirect("/login");
  }
  return (
    <Shell user={{ id: user.id, name: user.name, email: user.email, platformRole: user.platformRole }}>
      {children}
    </Shell>
  );
}
