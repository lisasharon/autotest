import { inflateSync } from "node:zlib";

export type PixelScan = { width: number; height: number; blankRatio: number; flatRatio?: number; varied?: boolean; mean: number; readable: boolean };

export type VisionJudgement = {
  blank: boolean;
  entryOpened: boolean;
  uiRendered: boolean;
  betExecuted: false;
  needsHuman: boolean;
  reason: string;
  provider: "local-pixel" | "configured-vision";
};

export function scanPng(png: Buffer): PixelScan {
  try {
    const decoded = decodePng(png);
    if (!decoded) return { width: 0, height: 0, blankRatio: 1, flatRatio: 1, varied: false, mean: 0, readable: false };
    let blank = 0;
    let flat = 0;
    let total = 0;
    let sum = 0;
    const colors = new Map<number, number>();
    const step = Math.max(1, Math.floor(decoded.pixels.length / 4 / 4000));
    for (let index = 0; index < decoded.pixels.length; index += 4 * step) {
      const red = decoded.pixels[index] ?? 0;
      const green = decoded.pixels[index + 1] ?? 0;
      const blue = decoded.pixels[index + 2] ?? 0;
      const mean = (red + green + blue) / 3;
      const spread = Math.max(red, green, blue) - Math.min(red, green, blue);
      if (spread < 18) flat += 1;
      if (spread < 12 && (mean < 18 || mean > 245)) blank += 1;
      const bucket = ((red >> 4) << 8) | ((green >> 4) << 4) | (blue >> 4);
      colors.set(bucket, (colors.get(bucket) || 0) + 1);
      sum += mean;
      total += 1;
    }
    const dominant = total ? Math.max(0, ...colors.values()) / total : 1;
    return { width: decoded.width, height: decoded.height, blankRatio: total ? blank / total : 1, flatRatio: total ? flat / total : 1, varied: colors.size >= 2 && dominant < 0.9, mean: total ? sum / total : 0, readable: true };
  } catch {
    return { width: 0, height: 0, blankRatio: 1, flatRatio: 1, varied: false, mean: 0, readable: false };
  }
}

export const SCREEN_DIFF_MEAN = 24;

export function pngDifference(left: Buffer, right: Buffer) {
  try {
    const first = decodePng(left);
    const second = decodePng(right);
    if (!first || !second || first.width !== second.width || first.height !== second.height || !first.pixels.length) {
      return { comparable: false, meanDelta: 255, changed: true };
    }
    let sum = 0;
    let count = 0;
    const step = Math.max(1, Math.floor(first.pixels.length / 4 / 2000));
    for (let index = 0; index < first.pixels.length; index += 4 * step) {
      const red = Math.abs((first.pixels[index] ?? 0) - (second.pixels[index] ?? 0));
      const green = Math.abs((first.pixels[index + 1] ?? 0) - (second.pixels[index + 1] ?? 0));
      const blue = Math.abs((first.pixels[index + 2] ?? 0) - (second.pixels[index + 2] ?? 0));
      sum += (red + green + blue) / 3;
      count += 1;
    }
    const meanDelta = count ? sum / count : 255;
    return { comparable: true, meanDelta, changed: meanDelta >= SCREEN_DIFF_MEAN };
  } catch {
    return { comparable: false, meanDelta: 255, changed: true };
  }
}

export function paintIsMeaningful(scan: PixelScan) {
  const flatRatio = scan.flatRatio ?? 0;
  return scan.readable && scan.width >= 8 && scan.height >= 8 && scan.blankRatio < 0.85 && flatRatio < 0.82 && scan.varied !== false;
}

export function visionFromPixels(scan: PixelScan): VisionJudgement {
  if (!scan.readable) {
    return { blank: true, entryOpened: false, uiRendered: false, betExecuted: false, needsHuman: true, reason: "截图像素无法读取，不能判断画面。", provider: "local-pixel" };
  }
  const blank = scan.blankRatio >= 0.97;
  return {
    blank,
    entryOpened: !blank,
    uiRendered: !blank && scan.width >= 8 && scan.height >= 8,
    betExecuted: false,
    needsHuman: blank,
    reason: blank ? "像素层判定为空白或近乎纯色，需要人工确认。不是投注成功。" : "像素层看到非空白画面。这只说明界面有内容，不是投注成功，也不是下注功能验证通过。",
    provider: "local-pixel",
  };
}

export async function judgeGameScreenshot(png: Buffer): Promise<VisionJudgement> {
  const scan = scanPng(png);
  const local = visionFromPixels(scan);
  const endpoint = process.env.GAME_VISION_URL || "";
  if (!endpoint) return local;
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ imageBase64: png.toString("base64"), pixel: scan }),
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return { ...local, reason: `${local.reason} 视觉接口没有返回可用结果。` };
    const body = await response.json() as Partial<VisionJudgement>;
    return {
      blank: Boolean(body.blank),
      entryOpened: Boolean(body.entryOpened),
      uiRendered: Boolean(body.uiRendered),
      betExecuted: false,
      needsHuman: body.needsHuman !== false,
      reason: String(body.reason || local.reason).slice(0, 180),
      provider: "configured-vision",
    };
  } catch {
    return { ...local, reason: `${local.reason} 视觉接口未连通，已保留像素层结果。` };
  }
}

function decodePng(png: Buffer) {
  if (png.length < 8 || png.readUInt32BE(0) !== 0x89504e47) return null;
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 6;
  const idat: Buffer[] = [];
  while (offset + 8 <= png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("ascii", offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9] ?? 6;
    } else if (type === "IDAT") idat.push(Buffer.from(data));
    else if (type === "IEND") break;
    offset += 12 + length;
  }
  if (!width || !height || colorType !== 6 && colorType !== 2) return null;
  const channels = colorType === 6 ? 4 : 3;
  const inflated = inflateSync(Buffer.concat(idat));
  const pixels = Buffer.alloc(width * height * 4);
  const stride = width * channels;
  let source = 0;
  const prior = Buffer.alloc(stride);
  const current = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = inflated[source] ?? 0;
    source += 1;
    for (let index = 0; index < stride; index += 1) current[index] = inflated[source + index] ?? 0;
    source += stride;
    for (let index = 0; index < stride; index += 1) {
      const left = index >= channels ? current[index - channels] ?? 0 : 0;
      const up = prior[index] ?? 0;
      const upLeft = index >= channels ? prior[index - channels] ?? 0 : 0;
      const raw = current[index] ?? 0;
      if (filter === 1) current[index] = (raw + left) & 255;
      else if (filter === 2) current[index] = (raw + up) & 255;
      else if (filter === 3) current[index] = (raw + Math.floor((left + up) / 2)) & 255;
      else if (filter === 4) current[index] = (raw + paeth(left, up, upLeft)) & 255;
      else if (filter !== 0) return null;
    }
    for (let x = 0; x < width; x += 1) {
      const at = y * width * 4 + x * 4;
      const from = x * channels;
      pixels[at] = current[from] ?? 0;
      pixels[at + 1] = current[from + 1] ?? 0;
      pixels[at + 2] = current[from + 2] ?? 0;
      pixels[at + 3] = channels === 4 ? current[from + 3] ?? 255 : 255;
    }
    current.copy(prior);
  }
  return { width, height, pixels };
}

function paeth(left: number, up: number, upLeft: number) {
  const estimate = left + up - upLeft;
  const leftDistance = Math.abs(estimate - left);
  const upDistance = Math.abs(estimate - up);
  const diagonal = Math.abs(estimate - upLeft);
  if (leftDistance <= upDistance && leftDistance <= diagonal) return left;
  if (upDistance <= diagonal) return up;
  return upLeft;
}
