export const sleepMinutes = [0, 15, 30, 60, 120] as const;
export type SleepMinutes = typeof sleepMinutes[number];

export function surpriseChannel(numbers: readonly number[], current: number, random = Math.random): number | undefined {
  const choices = numbers.filter((number) => number !== current);
  return choices[Math.floor(random() * choices.length)];
}

export function lastChannel(recents: readonly number[], current: number, available: readonly number[]): number | undefined {
  return recents.find((number) => number !== current && available.includes(number));
}

export function recordTune(recents: readonly number[], current: number, next: number): number[] {
  return [next, current, ...recents.filter((number) => number !== next && number !== current)].slice(0, 20);
}

export function scheduleSleepExpiry(deadline: number, onExpire: () => void): () => void {
  const timer = setTimeout(onExpire, Math.max(0, deadline - Date.now()));
  return () => clearTimeout(timer);
}
