import { Solar } from "lunar-typescript";

export type LunarKind = "festival" | "jieqi" | "lunar" | "normal";

export interface LunarInfo {
  text: string;
  kind: LunarKind;
}

const FESTIVAL_ALIAS: Record<string, string> = {
  元旦节: "元旦",
  端午节: "端午",
  中秋节: "中秋",
  国庆节: "国庆",
  春节: "春节",
  除夕: "除夕",
  劳动节: "劳动节",
  清明节: "清明",
};

function normalizeFestival(raw: string): string {
  return FESTIVAL_ALIAS[raw] || raw.replace(/节$/, "");
}

/** 取某天的农历/节气/节日文字，优先级：节日 > 节气 > 农历日 */
export function lunarInfo(year: number, month: number, day: number): LunarInfo {
  try {
    const solar = Solar.fromYmd(year, month, day);
    const lunar = solar.getLunar();
    const solarFest = solar.getFestivals();
    if (solarFest.length > 0) {
      return { text: normalizeFestival(solarFest[0]), kind: "festival" };
    }
    const lunarFest = lunar.getFestivals();
    if (lunarFest.length > 0) {
      return { text: normalizeFestival(lunarFest[0]), kind: "festival" };
    }
    const jq = lunar.getJieQi();
    if (jq) {
      return { text: jq, kind: "jieqi" };
    }
    const dayCn = lunar.getDayInChinese();
    if (dayCn === "初一") {
      return { text: `${lunar.getMonthInChinese()}月`, kind: "lunar" };
    }
    return { text: dayCn, kind: "normal" };
  } catch {
    return { text: "", kind: "normal" };
  }
}

export function lunarFullLabel(year: number, month: number, day: number): string {
  try {
    const solar = Solar.fromYmd(year, month, day);
    const lunar = solar.getLunar();
    const monthCn = lunar.getMonthInChinese();
    const dayCn = lunar.getDayInChinese();
    const jq = lunar.getJieQi();
    const fest = solar.getFestivals()[0] || lunar.getFestivals()[0] || "";
    const parts = [`农历${monthCn}月${dayCn}`];
    if (jq) parts.push(jq);
    if (fest) parts.push(normalizeFestival(fest));
    return parts.join(" · ");
  } catch {
    return "";
  }
}
