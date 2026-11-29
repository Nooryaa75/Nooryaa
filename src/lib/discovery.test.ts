import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { DEFAULT_FILTERS, MAX_SEARCH_RADIUS_KM, distanceKm, queryDiscoveryProfiles, searchScope } from "./discovery";

test("la recherche est mondiale par défaut, sans limite de 500 km", () => {
  assert.equal(DEFAULT_FILTERS.radiusEnabled, false);
  assert.ok(MAX_SEARCH_RADIUS_KM > distanceKm(48.8566, 2.3522, -41.2866, 174.7756));
});

test("le choix mondial conserve tous les critères sauf la localisation", () => {
  const before = { ...DEFAULT_FILTERS, radiusEnabled: true, city: "Paris", originLabel: "Paris, France", originLat: 48.8566, originLng: 2.3522, ageMin: 25, ageMax: 40, country: "Maroc", salat: "yes", wantsChildren: "yes" };
  assert.deepEqual(searchScope(before, true), { ...before, radiusEnabled: false, city: "", originLabel: "", originLat: null, originLng: null });
  assert.equal(searchScope(before, false).radiusEnabled, true);
});

test("un membre de Paris trouve un profil au-delà de 500 km avec ses critères conservés", async () => {
  const equalities: Record<string, unknown> = {};
  const candidates = [
    { id: "distant", city: "Sydney", country: "Australie", latitude: -33.8688, longitude: 151.2093, gender: "femme", salat_quotidienne: true },
    { id: "blocked", city: "Sydney", country: "Australie", latitude: -33.8688, longitude: 151.2093, gender: "femme", salat_quotidienne: true },
  ];
  const query = {
    select() { return this; },
    eq(column: string, value: unknown) { equalities[column] = value; return this; },
    is() { return this; }, neq() { return this; }, gte() { return this; }, lte() { return this; }, or() { return this; }, order() { return this; },
    async limit() { return { data: candidates, error: null }; },
  };
  const client = { from: () => query } as unknown as SupabaseClient<Database>;
  const options = {
    me: { id: "paris", gender: "homme", latitude: 48.8566, longitude: 2.3522 },
    filters: { ...DEFAULT_FILTERS, country: "Australie", salat: "yes" },
    excluded: ["blocked"], supabase: client,
  };
  assert.ok(distanceKm(48.8566, 2.3522, -33.8688, 151.2093) > 500);
  const worldwide = await queryDiscoveryProfiles(options);
  assert.deepEqual(worldwide.map((p) => p.id), ["distant"]);
  assert.equal(equalities["country"], "Australie");
  assert.equal(equalities["salat_quotidienne"], true);
  assert.equal(equalities["gender"], "femme");
  const nearby = await queryDiscoveryProfiles({ ...options, filters: { ...options.filters, radiusEnabled: true, radiusKm: 500 } });
  assert.deepEqual(nearby, []);
});