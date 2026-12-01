import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeDeleted, daysRegistered, durationBucket, type DeletedAccount } from "./deleted-accounts";

const row = (reason: string | null, reg: string | null, del: string): DeletedAccount => ({
  id: Math.random().toString(), reason, details: null, created_at: del, pseudo: null, email: null, gender: null,
  birthdate: null, city: null, country: null, registered_at: reg, was_onboarded: null, platform: null,
});

test("temps passé inscrit = suppression - inscription", () => {
  assert.equal(daysRegistered("2026-11-01T00:00:00Z", "2026-11-11T00:00:00Z"), 10);
  assert.equal(daysRegistered(null, "2026-11-11T00:00:00Z"), null);
});

test("tranches de durée", () => {
  assert.equal(durationBucket(0.5), "Moins d'un jour");
  assert.equal(durationBucket(7), "1 à 7 jours");
  assert.equal(durationBucket(30), "8 à 30 jours");
  assert.equal(durationBucket(31), "Plus de 30 jours");
  assert.equal(durationBucket(null), "Inconnue");
});

test("motifs comptés, en pourcentage, triés", () => {
  const a = analyzeDeleted([
    row("Trop cher", "2026-11-01T00:00:00Z", "2026-11-03T00:00:00Z"),
    row("Pas assez de profils dans ma région", "2026-11-01T00:00:00Z", "2026-11-05T00:00:00Z"),
    row("Pas assez de profils dans ma région", null, "2026-11-05T00:00:00Z"),
    row(null, null, "2026-11-05T00:00:00Z"),
  ]);
  assert.equal(a.total, 4);
  assert.deepEqual(a.reasons[0], { label: "Pas assez de profils dans ma région", count: 2, percent: 50, averageDays: 4 });
  assert.ok(a.reasons.some((r) => r.label === "Non précisé"));
  assert.equal(a.averageDays, 3);
});
