import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { exportDiscovery } from "@/server/discovery";

export const GET = handle(async (request, context) => {
  const { taskId } = await context.params;
  const format = new URL(request.url).searchParams.get("format") === "csv" ? "csv" : "json";
  const file = await exportDiscovery(await requireUser(), taskId, format);
  return new Response(file.body, {
    headers: {
      "content-type": file.contentType,
      "content-disposition": `attachment; filename="${file.filename}"`,
    },
  });
});
