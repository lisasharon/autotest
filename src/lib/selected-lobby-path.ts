function normalizedPath(startPath: string) {
  return (startPath || "/").split("?")[0].split("#")[0].replace(/\/+$/, "") || "/";
}

export function providerShelfPath(vendor: string, startPath: string) {
  const code = vendor.trim();
  const base = normalizedPath(startPath);
  if (base !== "/casino" && !base.startsWith("/casino/")) return base;
  if (!/^[\w.-]{1,40}$/.test(code)) return base;
  const path = `/casino/category/provider/${code}`;
  return path === base ? base : path;
}

export function selectedLobbyPath(startPath: string) {
  const base = normalizedPath(startPath);
  if (base === "/casino" || base.startsWith("/casino/")) return "/casino";
  return base;
}

export function categoryPageCountsAsCatalog(targetPathname: string) {
  return normalizedPath(targetPathname) !== "/casino";
}
