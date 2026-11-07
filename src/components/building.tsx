import { PageFrame } from "@/components/page-frame";

export function Building({ title, note }: { title: string; note: string }) {
  return (
    <PageFrame header={<h1 className="text-xl font-semibold">{title}</h1>}>
      <section className="max-w-2xl rounded-xl border border-[#e6e9f2] bg-white p-6 shadow-sm">
        <div className="text-sm font-medium text-[#4f46e5]">建设中</div>
        <p className="mt-2 text-sm leading-6 text-slate-600">{note}</p>
      </section>
    </PageFrame>
  );
}
