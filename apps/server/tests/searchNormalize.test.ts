import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { normalizeSearchText, sqlNormalize } from "@cashier/shared";
import { openDb } from "../src/db/index.js";

const CASE_CHARS = [
  "أ", "إ", "آ", "ٱ", "ا", "ى", "ي", "ئ", "ؤ", "و", "ة", "ه",
  "\u064b", "\u064c", "\u064d", "\u064e", "\u064f", "\u0650", "\u0651", "\u0652",
  "\u0670", "\u0640",
  ..."٠١٢٣٤٥٦٧٨٩",
  ..."۰۱۲۳۴۵۶۷۸۹",
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
  " ", "\t", "\n", "\r", "Sh", "á",
];

const SENTENCES = [
  "أحمد إبراهيم آل ٱلخطيب",
  "مُحَمَّدٌ_al‑مُهَنْدِس",
  "اَلْجَوَّالُ  ／  شاحن    سريع",
  "ايفون ١٥ برو ماكس ۰۱۲۳۴۵۶۷۸۹",
  "HP EliteBook\tLaptop\nProBook",
  "ồng   teş",
];

function sqlValue(input: string): string {
  const db = openDb(":memory:");
  try {
    db.prepare("CREATE TABLE sample(value TEXT)").run();
    db.prepare("INSERT INTO sample(value) VALUES (?)").run(input);
    const row = db
      .prepare(`SELECT ${sqlNormalize("value")} AS value FROM sample`)
      .get() as { value: string };
    return row.value;
  } finally {
    db.close();
  }
}

describe("search normalization — one JS source, one SQL twin", () => {
  it("gives the same result for every mapped character", () => {
    for (const ch of CASE_CHARS) {
      expect(sqlValue(ch), JSON.stringify(ch)).toBe(normalizeSearchText(ch));
    }
  });

  it("gives the same result for mixed sample sentences", () => {
    for (const sentence of SENTENCES) {
      expect(sqlValue(sentence), sentence).toBe(normalizeSearchText(sentence));
    }
  });

  it("collapses whitespace in both engines and maps every hamza form to ا", () => {
    const input = "أداة  \t إكسسوار \n آخَر   ٱلبيع";
    expect(normalizeSearchText(input)).toBe("اداه اكسسوار اخر البيع");
    expect(sqlValue(input)).toBe("اداه اكسسوار اخر البيع");
  });

  it("migration 0036 uses the shared SQL expression verbatim", () => {
    const migration = fileURLToPath(
      new URL("../src/db/migrations/0036_search_fts.sql", import.meta.url),
    );
    const sql = fs.readFileSync(migration, "utf8");
    expect(sql).toContain(sqlNormalize("raw_text"));
  });
});
