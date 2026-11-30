import { test } from "node:test";
import assert from "node:assert/strict";
import { saveSwipeDecision } from "./swipe-decision";

test("after 5 likes, a refused sixth like never hides its target, which can be liked tomorrow", async () => {
  let used = 5;
  const passes = new Set<string>();
  const likes = new Set<string>();
  const decide = () => saveSwipeDecision(
    async () => {
      if (used >= 5) return { error: { message: "LIKE_LIMIT_REACHED" } };
      used += 1;
      likes.add("target");
      return { error: null };
    },
    async () => { passes.add("target"); return { error: null }; },
  );
  const refused = await decide();
  assert.equal(refused.likeError?.message, "LIKE_LIMIT_REACHED");
  assert.equal(passes.has("target"), false);
  assert.equal(likes.has("target"), false);
  used = 0;
  const accepted = await decide();
  assert.equal(accepted.likeError, null);
  assert.equal(likes.has("target"), true);
  assert.equal(passes.has("target"), true);
});

test("other like failures also leave the target available", async () => {
  let passCalls = 0;
  const result = await saveSwipeDecision(
    async () => ({ error: { message: "network failure" } }),
    async () => { passCalls += 1; return { error: null }; },
  );
  assert.equal(result.likeError?.message, "network failure");
  assert.equal(passCalls, 0);
});

test("an explicit pass or an already-liked target can still be saved", async () => {
  for (const error of [null, { message: "duplicate key" }]) {
    let passCalls = 0;
    await saveSwipeDecision(
      async () => ({ error }),
      async () => { passCalls += 1; return { error: null }; },
    );
    assert.equal(passCalls, 1);
  }
});

test("the pass write only starts after the like finishes successfully", async () => {
  const calls: string[] = [];
  await saveSwipeDecision(
    async () => { await Promise.resolve(); calls.push("like accepted"); return { error: null }; },
    async () => { calls.push("pass saved"); return { error: null }; },
  );
  assert.deepEqual(calls, ["like accepted", "pass saved"]);
});