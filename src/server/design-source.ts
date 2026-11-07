import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { ApiError } from "@/lib/errors";
import { isForbiddenHost } from "@/runner/ssrf";

export function assertDesignUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new ApiError(400, "原型或 UI 地址格式不正确");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new ApiError(400, "只允许 http 或 https 地址");
  if (url.username || url.password) throw new ApiError(400, "地址不能包含账号或密码");
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local") || isForbiddenHost(host) || host === "169.254.169.254" || host.endsWith("71j6cw89o01y.com")) {
    throw new ApiError(400, "这个地址不能用于读取原型或 UI");
  }
  if (isIP(host) && isPrivate(host)) throw new ApiError(400, "不能读取内网地址，请把说明贴到文本框");
  return url;
}

export function axurePageName(raw: string) {
  const url = new URL(raw.trim());
  const page = new URLSearchParams(url.hash.replace(/^#/, "")).get("p") || "";
  return page.replace(/[\r\n]/g, " ").trim().slice(0, 80);
}

export async function readDesignSource(raw: string) {
  const url = assertDesignUrl(raw);
  if (isAxureHost(url.hostname)) return readAxure(url);
  await assertPublic(url);
  const response = await fetchLimited(url);
  const type = response.headers.get("content-type") || "";
  if (type.startsWith("image/")) {
    return { ok: false, title: "", text: "", note: "这是图片，文字不会自动识别。请把图中说明贴到文本框。本次不会把它当成已读取的原型。" };
  }
  const html = await response.text();
  const text = htmlToText(html).slice(0, 20000);
  const title = /<title[^>]*>([^<]{1,120})/i.exec(html)?.[1]?.trim() || "";
  if (text.trim().length < 40) {
    return { ok: false, title, text: "", note: `页面没有足够正文${title ? `（标题：${title}）` : ""}。请把说明贴到文本框。本次不会根据这个链接编造分析。` };
  }
  return { ok: true, title, text, note: `已提取正文 ${text.trim().length} 字。` };
}

function isAxureHost(host: string) {
  const name = host.toLowerCase();
  return name === "axshare.com" || name.endsWith(".axshare.com") || name === "axure.cloud" || name.endsWith(".axure.cloud");
}

async function readAxure(url: URL) {
  const page = axurePageName(url.toString());
  let title = "";
  try {
    const endpoint = assertDesignUrl(`https://app.axure.cloud/oembed?url=${encodeURIComponent(`${url.origin}/`)}`);
    await assertPublic(endpoint);
    const response = await fetchLimited(endpoint);
    const data = JSON.parse(await response.text()) as { title?: unknown };
    title = typeof data.title === "string" ? data.title.trim().slice(0, 120) : "";
  } catch {
    title = "";
  }
  const named = title ? `「${title}」` : "这个 Axure 原型";
  const current = page ? `，当前页「${page}」` : "";
  return {
    ok: false,
    title,
    text: "",
    note: `这个链接可以在浏览器打开。已识别原型${named}${current}。活动说明不是必填。Axure 页面正文由脚本加载，服务器读不到文字，因此这次只记录原型和页面名称，不根据未读到的正文编造用例。`,
  };
}

async function fetchLimited(url: URL) {
  let current = url;
  for (let hop = 0; hop < 3; hop += 1) {
    await assertPublic(current);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(current, { redirect: "manual", signal: controller.signal });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        if (!location) throw new ApiError(400, "原型地址重定向无效");
        current = assertDesignUrl(new URL(location, current).toString());
        continue;
      }
      if (!response.ok) throw new ApiError(400, "原型地址无法读取");
      return response;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(400, "原型地址无法读取");
    } finally {
      clearTimeout(timer);
    }
  }
  throw new ApiError(400, "原型地址重定向过多");
}

async function assertPublic(url: URL) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((item) => item.address);
  if (addresses.length === 0 || addresses.some((address) => isPrivate(address))) {
    throw new ApiError(400, "不能读取内网地址，请把说明贴到文本框");
  }
}

function isPrivate(ip: string) {
  const value = ip.toLowerCase();
  return value === "127.0.0.1" || value === "::1" || value.startsWith("10.") || value.startsWith("192.168.") || /^172\.(1[6-9]|2\d|3[0-1])\./.test(value) || value.startsWith("169.254.") || value === "0.0.0.0";
}

function htmlToText(html: string) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, "\n")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
