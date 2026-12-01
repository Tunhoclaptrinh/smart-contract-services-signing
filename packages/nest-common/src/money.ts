/**
 * Shared money utilities for Vietnamese Dong (VND).
 *
 * Canonical storage and wire convention: non-negative integer string in whole VND
 * (for example "1000000000", never floats, never scaled in millions).
 * Kept identical between `@sc/nest-common` and the web's `@scw/contracts`.
 */

export const VND_PATTERN = /^(?:0|[1-9]\d*)$/;

/** Upper validation bound for a single contract or invoice (1,000,000 million VND = 10^12 VND). */
export const MAX_CONTRACT_VND = "1000000000000";

const BILLION = 1_000_000_000n;
const MILLION = 1_000_000n;

export type MoneyRounding = "half-up" | "floor" | "ceil" | "half-even";
export type MoneyFormatContext = "full" | "compact" | "million";

export type MoneyInput = string | bigint;

/** True when `value` is a canonical whole-VND string ("0" or digits without leading zeroes). */
export function isVndString(value: unknown): value is string {
  return typeof value === "string" && VND_PATTERN.test(value);
}

/** Parses a canonical whole-VND string into a non-negative `bigint`; rejects floats and bad inputs. */
export function parseVnd(value: unknown): bigint {
  if (typeof value !== "string")
    throw new Error("INVALID_MONEY_VND: expected string");
  const trimmed = value.trim();
  if (!VND_PATTERN.test(trimmed))
    throw new Error(`INVALID_MONEY_VND: "${value}"`);
  return BigInt(trimmed);
}

/** Non-throwing variant of `parseVnd` for UI or validation callers. */
export function tryParseVnd(value: unknown): bigint | null {
  try {
    return parseVnd(value);
  } catch {
    return null;
  }
}

function toBigIntVnd(value: MoneyInput): bigint {
  if (typeof value === "bigint") {
    if (value < 0n) throw new Error("INVALID_MONEY_VND: negative bigint");
    return value;
  }
  return parseVnd(value);
}

/** Formats a non-negative `bigint` back to a canonical whole-VND string. */
export function toVndString(amount: bigint): string {
  if (typeof amount !== "bigint" || amount < 0n)
    throw new Error("INVALID_MONEY_VND: expected non-negative bigint");
  return amount.toString();
}

/** Converts a non-negative decimal string expressed in millions (up to 6 decimal places) into whole VND. */
export function millionToVnd(value: unknown): string {
  if (typeof value !== "string")
    throw new Error("INVALID_MONEY_MILLION: expected string");
  const trimmed = value.trim();
  const match = /^(\d+)(?:[.,](\d{1,6}))?$/.exec(trimmed);
  if (!match) throw new Error(`INVALID_MONEY_MILLION: "${value}"`);
  const [, whole, frac = ""] = match;
  return (BigInt(whole) * MILLION + BigInt(frac.padEnd(6, "0"))).toString();
}

/** Compares two VND amounts with exact `BigInt` precision (-1, 0, or 1). */
export function compareVnd(a: MoneyInput, b: MoneyInput): -1 | 0 | 1 {
  const va = toBigIntVnd(a);
  const vb = toBigIntVnd(b);
  if (va < vb) return -1;
  if (va > vb) return 1;
  return 0;
}

/** Sums zero or more VND amounts with exact `BigInt` precision. */
export function addVnd(...values: MoneyInput[]): string {
  let total = 0n;
  for (const v of values) total += toBigIntVnd(v);
  return total.toString();
}

/** Subtracts `b` from `a`; rejects when `b > a` so stored VND amounts stay non-negative. */
export function subtractVnd(a: MoneyInput, b: MoneyInput): string {
  const va = toBigIntVnd(a);
  const vb = toBigIntVnd(b);
  if (vb > va) throw new Error("INVALID_MONEY_VND: result would be negative");
  return (va - vb).toString();
}

function divideAndRound(
  numerator: bigint,
  denominator: bigint,
  rounding: MoneyRounding,
): bigint {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  if (remainder === 0n) return quotient;
  if (rounding === "floor") return quotient;
  if (rounding === "ceil") return quotient + 1n;
  const twice = remainder * 2n;
  if (rounding === "half-up")
    return twice >= denominator ? quotient + 1n : quotient;
  if (twice > denominator) return quotient + 1n;
  if (twice < denominator) return quotient;
  return quotient % 2n === 1n ? quotient + 1n : quotient;
}

function parseNonNegativeDecimal(rate: string): { num: bigint; scale: bigint } {
  if (typeof rate !== "string")
    throw new Error("INVALID_MONEY_RATE: expected string");
  const trimmed = rate.trim();
  const match = /^(\d+)(?:[.,](\d+))?$/.exec(trimmed);
  if (!match) throw new Error(`INVALID_MONEY_RATE: "${rate}"`);
  const [, whole, frac = ""] = match;
  return {
    num: BigInt(`${whole}${frac}`),
    scale: 10n ** BigInt(frac.length),
  };
}

/**
 * Multiplies a VND amount by a decimal ratio (for example `"0.08"` or `"1.05"`) using exact
 * `BigInt` rational arithmetic and explicit integer VND rounding.
 */
export function multiplyVndByRate(
  amount: MoneyInput,
  rate: string,
  rounding: MoneyRounding = "half-up",
): string {
  const base = toBigIntVnd(amount);
  const { num, scale } = parseNonNegativeDecimal(rate);
  return divideAndRound(base * num, scale, rounding).toString();
}

/**
 * Multiplies a VND amount by a percentage string (for example `"33.33"` for `33.33%` = `33.33 / 100`)
 * using exact `BigInt` arithmetic and explicit integer VND rounding.
 */
export function multiplyVndByPercent(
  amount: MoneyInput,
  percent: string,
  rounding: MoneyRounding = "half-up",
): string {
  const base = toBigIntVnd(amount);
  const { num, scale } = parseNonNegativeDecimal(percent);
  return divideAndRound(base * num, scale * 100n, rounding).toString();
}

function groupDigits(digits: string, separator: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, separator);
}

function formatScaledUnit(
  amount: bigint,
  unitSize: bigint,
  groupSep: string,
  decimalSep: string,
): { text: string; scaledHundredths: bigint } {
  const scaledHundredths = divideAndRound(amount * 100n, unitSize, "half-up");
  const whole = (scaledHundredths / 100n).toString();
  const fracRaw = String(scaledHundredths % 100n).padStart(2, "0");
  const frac = fracRaw.replace(/0+$/, "");
  const formattedWhole = groupDigits(whole, groupSep);
  return {
    text: frac ? `${formattedWhole}${decimalSep}${frac}` : formattedWhole,
    scaledHundredths,
  };
}

/**
 * Formats a canonical VND amount for display in Vietnamese (`vi`) or English (`en`):
 * - `full` (default): `"1.000.000.000 ₫"` (`vi`) / `"1,000,000,000 ₫"` (`en`)
 * - `compact`: `"1 tỷ"` / `"500 triệu"` / `"500.000 ₫"` (`vi`), `"1B ₫"` / `"500M ₫"` / `"500,000 ₫"` (`en`)
 * - `million`: `"1.000 triệu"` (`vi`) / `"1,000 million"` (`en`)
 */
export function formatVnd(
  value: MoneyInput,
  options: { context?: MoneyFormatContext; locale?: string } = {},
): string {
  const amount = toBigIntVnd(value);
  const context = options.context ?? "full";
  const lang = options.locale?.toLowerCase().startsWith("en") ? "en" : "vi";
  const groupSep = lang === "en" ? "," : ".";
  const decimalSep = lang === "en" ? "." : ",";

  if (context === "full")
    return `${groupDigits(amount.toString(), groupSep)} ₫`;

  if (context === "million") {
    const { text } = formatScaledUnit(amount, MILLION, groupSep, decimalSep);
    return lang === "en" ? `${text} million` : `${text} triệu`;
  }

  if (amount >= BILLION) {
    const { text } = formatScaledUnit(amount, BILLION, groupSep, decimalSep);
    return lang === "en" ? `${text}B ₫` : `${text} tỷ`;
  }

  if (amount >= MILLION) {
    const millionScaled = formatScaledUnit(
      amount,
      MILLION,
      groupSep,
      decimalSep,
    );
    if (millionScaled.scaledHundredths >= 1000n * 100n) {
      const { text } = formatScaledUnit(amount, BILLION, groupSep, decimalSep);
      return lang === "en" ? `${text}B ₫` : `${text} tỷ`;
    }
    return lang === "en"
      ? `${millionScaled.text}M ₫`
      : `${millionScaled.text} triệu`;
  }

  return `${groupDigits(amount.toString(), groupSep)} ₫`;
}

/**
 * Safe formatting helper for UI display when incoming data may be nullable or invalid.
 * Returns `""` for null/undefined and falls back to raw string when not a valid VND integer.
 */
export function tryFormatVnd(
  value: unknown,
  options: { context?: MoneyFormatContext; locale?: string } = {},
): string {
  if (value === null || value === undefined || value === "") return "";
  const parsed = typeof value === "bigint" ? value : tryParseVnd(value);
  if (parsed === null || parsed < 0n) return String(value);
  return formatVnd(parsed, options);
}
