import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  addVnd,
  compareVnd,
  formatVnd,
  isVndString,
  millionToVnd,
  multiplyVndByPercent,
  multiplyVndByRate,
  parseVnd,
  subtractVnd,
  toVndString,
  tryFormatVnd,
  tryParseVnd,
} from "../dist/index.js";

const rootDir = fileURLToPath(new URL("../../..", import.meta.url));

test("money-vnd.v1.json schema documents whole VND integer string convention", () => {
  const schema = JSON.parse(
    readFileSync(
      resolve(rootDir, "packages/contracts/schemas/money-vnd.v1.json"),
      "utf8",
    ),
  );
  assert.equal(schema.$id, "scw:money-vnd:v1");
  const pattern = new RegExp(schema.pattern);
  assert.equal(pattern.test("0"), true);
  assert.equal(pattern.test("1000000000"), true);
  assert.equal(pattern.test("0100"), false);
  assert.equal(pattern.test("1000.5"), false);
  assert.equal(pattern.test("-100"), false);
});

test("parseVnd handles zero, large BigInt values, and rejects invalid inputs", () => {
  assert.equal(parseVnd("0"), 0n);
  assert.equal(parseVnd("1000000000"), 1_000_000_000n);
  // Larger than Number.MAX_SAFE_INTEGER (9,007,199,254,740,991)
  assert.equal(
    parseVnd("999999999999999999999999"),
    999_999_999_999_999_999_999_999n,
  );
  assert.equal(
    toVndString(999_999_999_999_999_999_999_999n),
    "999999999999999999999999",
  );

  assert.equal(isVndString("1000000000"), true);
  assert.equal(isVndString("0"), true);
  assert.equal(isVndString("01"), false);
  assert.equal(isVndString("100.00"), false);

  for (const bad of [
    "",
    "   ",
    "00",
    "0123",
    "-100",
    "100.5",
    "100,5",
    "1e9",
    "1_000",
    "abc",
    null,
    undefined,
    1000,
    1000.5,
    NaN,
  ]) {
    assert.throws(() => parseVnd(bad), /INVALID_MONEY_VND/, String(bad));
    assert.equal(tryParseVnd(bad), null);
  }
  assert.throws(() => toVndString(-1n), /INVALID_MONEY_VND/);
});

test("compareVnd, addVnd, subtractVnd, and millionToVnd stay exact on huge values", () => {
  assert.equal(compareVnd("0", "0"), 0);
  assert.equal(compareVnd("0", "1"), -1);
  assert.equal(compareVnd("1000000000", "999999999"), 1);
  assert.equal(
    compareVnd("9007199254740993", "9007199254740992"),
    1,
    "must not lose precision past Number.MAX_SAFE_INTEGER",
  );

  assert.equal(addVnd(), "0");
  assert.equal(
    addVnd("9007199254740992", "9007199254740993", "1000000000"),
    "18014399509481985",
  );
  assert.equal(subtractVnd("1000000000", "250000000"), "750000000");
  assert.equal(subtractVnd("500", "500"), "0");
  assert.throws(() => subtractVnd("100", "101"), /negative/);

  assert.equal(millionToVnd("0"), "0");
  assert.equal(millionToVnd("1000.00"), "1000000000");
  assert.equal(millionToVnd("0.000001"), "1");
  assert.throws(() => millionToVnd("1.1234567"), /INVALID_MONEY_MILLION/);
  assert.throws(() => millionToVnd("-1"), /INVALID_MONEY_MILLION/);
});

test("multiplyVndByRate and multiplyVndByPercent handle zero, large numbers, rounding, and bad rates", () => {
  assert.equal(multiplyVndByRate("0", "0.08"), "0");
  assert.equal(multiplyVndByPercent("1000000000", "0"), "0");
  assert.equal(multiplyVndByPercent("1000000000", "30"), "300000000");
  assert.equal(multiplyVndByPercent("1000000000", "33.33"), "333300000");

  // Halfway rounding: 5 * 0.5 = 2.5
  assert.equal(multiplyVndByRate("5", "0.5", "half-up"), "3");
  assert.equal(multiplyVndByRate("5", "0.5", "floor"), "2");
  assert.equal(multiplyVndByRate("5", "0.5", "ceil"), "3");
  assert.equal(multiplyVndByRate("5", "0.5", "half-even"), "2");
  // 3 * 0.5 = 1.5 -> half-even picks 2 (even)
  assert.equal(multiplyVndByRate("3", "0.5", "half-even"), "2");

  // Huge number beyond MAX_SAFE_INTEGER * 33.33%
  assert.equal(
    multiplyVndByPercent("30000000000000000000", "33.33"),
    "9999000000000000000",
  );

  for (const badRate of ["", "-0.1", "abc", "1e-2", null]) {
    assert.throws(
      () => multiplyVndByRate("1000", badRate),
      /INVALID_MONEY_RATE/,
    );
  }
});

test("formatVnd renders full, compact, and million contexts in vi and en", () => {
  assert.equal(formatVnd("0", { locale: "vi" }), "0 ₫");
  assert.equal(formatVnd("1000000000", { locale: "vi" }), "1.000.000.000 ₫");
  assert.equal(formatVnd("1000000000", { locale: "en" }), "1,000,000,000 ₫");
  assert.equal(
    formatVnd("12345678901234567890", { locale: "vi" }),
    "12.345.678.901.234.567.890 ₫",
  );

  assert.equal(
    formatVnd("1000000000", { context: "compact", locale: "vi" }),
    "1 tỷ",
  );
  assert.equal(
    formatVnd("1500000000", { context: "compact", locale: "vi" }),
    "1,5 tỷ",
  );
  assert.equal(
    formatVnd("500000000", { context: "compact", locale: "vi" }),
    "500 triệu",
  );
  assert.equal(
    formatVnd("999999999", { context: "compact", locale: "vi" }),
    "1 tỷ",
  );
  assert.equal(
    formatVnd("500000", { context: "compact", locale: "vi" }),
    "500.000 ₫",
  );

  assert.equal(
    formatVnd("1000000000", { context: "compact", locale: "en" }),
    "1B ₫",
  );
  assert.equal(
    formatVnd("500000000", { context: "compact", locale: "en" }),
    "500M ₫",
  );
  assert.equal(
    formatVnd("1000000000", { context: "million", locale: "vi" }),
    "1.000 triệu",
  );
  assert.equal(
    formatVnd("1000000000", { context: "million", locale: "en" }),
    "1,000 million",
  );

  assert.throws(() => formatVnd("100.5"), /INVALID_MONEY_VND/);
  assert.equal(tryFormatVnd(null), "");
  assert.equal(tryFormatVnd("n/a"), "n/a");
  assert.equal(tryFormatVnd("1000000000"), "1.000.000.000 ₫");
});
