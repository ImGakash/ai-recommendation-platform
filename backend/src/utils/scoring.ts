export function computeDwellMultiplier(dwellSeconds?: number | null): number {
  if (dwellSeconds === undefined || dwellSeconds === null || Number.isNaN(dwellSeconds)) {
    return 1;
  }
  const raw = Math.log(1 + Math.max(0, dwellSeconds) / 10);
  return Math.min(3, Math.max(0.5, raw));
}

export function computeDecayFactor(ageDays: number, halfLifeDays: number): number {
  if (halfLifeDays <= 0) return 1;
  return Math.pow(2, -Math.max(0, ageDays) / halfLifeDays);
}

export function minMaxNormalize(values: number[]): number[] {
  if (values.length === 0) return [];
  let min = values[0]!;
  let max = values[0]!;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (max === min) {
    return values.map((v) => (v > 0 ? 1 : 0));
  }
  const span = max - min;
  return values.map((v) => (v - min) / span);
}
