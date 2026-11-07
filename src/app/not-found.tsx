import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-lg px-6 py-24 text-center">
      <h1 className="text-2xl font-semibold">页面不存在</h1>
      <p className="mt-2 text-sm text-stone-600">这个地址没有对应页面。项目列表在 /projects。</p>
      <Link className="mt-4 inline-block text-sm text-[#4f46e5]" href="/projects">打开项目列表</Link>
    </div>
  );
}
