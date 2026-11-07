export const testDomains = [
  { id: "member", label: "会员与账户", keywords: ["注册", "登录", "会员", "VIP", "会话", "设备", "账户"] },
  { id: "sport", label: "体育与注单", keywords: ["体育", "赛事", "滚球", "赔率", "注单"] },
  { id: "casino", label: "娱乐场与游戏", keywords: ["娱乐场", "游戏", "厂商", "大厅"] },
  { id: "campaign", label: "活动与营销", keywords: ["活动", "优惠", "领取", "红包", "签到"] },
  { id: "agent", label: "代理与返佣", keywords: ["代理", "佣金", "返佣", "推荐"] },
  { id: "payment", label: "资金与支付", keywords: ["存款", "提款", "支付", "回调", "订单", "彩金"] },
  { id: "site", label: "多站点与国际化", keywords: ["站点", "语言", "币种", "时区", "渠道"] },
  { id: "admin", label: "后台权限与审计", keywords: ["权限", "角色", "日志", "导出", "后台"] },
  { id: "perf", label: "性能与稳定性", keywords: ["性能", "延迟", "并发", "错误率"] },
] as const;

export function domainById(id: string) {
  return testDomains.find((item) => item.id === id);
}
