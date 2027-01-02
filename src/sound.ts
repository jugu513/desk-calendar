export type RemindSound = "beep" | "ding" | "chime" | "none";

export function normalizeRemindSound(v: unknown): RemindSound {
  return v === "ding" || v === "chime" || v === "none" ? v : "beep";
}

/** 当前时间是否落在勿扰时段（支持跨夜，如 22:00–08:00） */
export function inDnd(start: string, end: string, now: Date = new Date()): boolean {
  const parse = (t: string): number | null => {
    const m = /^(\d{2}):(\d{2})$/.exec(t || "");
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  };
  const s = parse(start);
  const e = parse(end);
  if (s === null || e === null || s === e) return false;
  const cur = now.getHours() * 60 + now.getMinutes();
  return s < e ? cur >= s && cur < e : cur >= s || cur < e;
}

let sharedCtx: AudioContext | null = null;

function audioCtx(): AudioContext | null {
  try {
    if (!sharedCtx && typeof AudioContext !== "undefined") sharedCtx = new AudioContext();
    if (sharedCtx && sharedCtx.state === "suspended") void sharedCtx.resume();
    return sharedCtx;
  } catch {
    return null;
  }
}

function tone(c: AudioContext, freq: number, at: number, dur: number, gain = 0.12): void {
  const osc = c.createOscillator();
  const amp = c.createGain();
  osc.type = "sine";
  osc.frequency.value = freq;
  amp.gain.setValueAtTime(0.0001, c.currentTime + at);
  amp.gain.exponentialRampToValueAtTime(gain, c.currentTime + at + 0.02);
  amp.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + at + dur);
  osc.connect(amp).connect(c.destination);
  osc.start(c.currentTime + at);
  osc.stop(c.currentTime + at + dur + 0.02);
}

export function playRemindSound(kind: string): void {
  const c = audioCtx();
  const k = normalizeRemindSound(kind);
  if (!c || k === "none") return;
  try {
    if (k === "beep") {
      tone(c, 880, 0, 0.16);
      tone(c, 880, 0.22, 0.16);
    } else if (k === "ding") {
      tone(c, 1175, 0, 0.5, 0.1);
      tone(c, 1568, 0.08, 0.4, 0.05);
    } else {
      tone(c, 523, 0, 0.3);
      tone(c, 659, 0.12, 0.3);
      tone(c, 784, 0.24, 0.45);
    }
  } catch {
    /* 没有音频输出时忽略 */
  }
}

/** 不在勿扰时段、且不是静音时播放提示音 */
export function playIfAllowed(sound: string, dndStart: string, dndEnd: string, now: Date = new Date()): boolean {
  if (inDnd(dndStart, dndEnd, now)) return false;
  if (normalizeRemindSound(sound) === "none") return false;
  playRemindSound(sound);
  return true;
}
