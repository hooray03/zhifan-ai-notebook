export function rational(raw: string): [bigint, bigint] | null {
  const value = raw
    .normalize("NFKC")
    .replace(/−/g, "-")
    .trim()
    .replace(/^x\s*=\s*/i, "")
    .replace(/\s*\/\s*/g, "/");
  if (value.length > 40) return null;
  const decimal = (s: string): [bigint, bigint] | null => {
    if (!/^[+-]?\d{1,12}(\.\d{1,8})?$/.test(s)) return null;
    const digits = s.split(".")[1]?.length ?? 0;
    return [BigInt(s.replace(".", "")), 10n ** BigInt(digits)];
  };
  const pieces = value.split("/");
  if (pieces.length === 1) return decimal(value);
  if (pieces.length !== 2) return null;
  const a = decimal(pieces[0]);
  const b = decimal(pieces[1]);
  if (!a || !b || b[0] === 0n) return null;
  return [a[0] * b[1], a[1] * b[0]];
}
export function sameAnswer(input: string, expected: string): boolean | null {
  const a = rational(input);
  const b = rational(expected);
  if (!a || !b) return null;
  return a[0] * b[1] === b[0] * a[1];
}
export function nextReview(
  correct: boolean,
  oldStreak: number,
  now = Date.now(),
) {
  const streak = correct ? oldStreak + 1 : 0;
  const days = correct ? [1, 3, 7][Math.min(streak - 1, 2)] : 0;
  const ms = correct ? days * 86400000 : 10 * 60000;
  return { streak, nextReviewAt: new Date(now + ms).toISOString() };
}
