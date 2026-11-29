import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { conversationPairs } from "./admin-conversations";

const msg = (sender: string, receiver: string, at: string, extra: Partial<{ content: string | null; image_path: string | null; audio_path: string | null; deleted_at: string | null }> = {}) => ({
  sender,
  receiver,
  content: extra.content ?? "salut",
  image_path: extra.image_path ?? null,
  audio_path: extra.audio_path ?? null,
  created_at: at,
  deleted_at: extra.deleted_at ?? null,
});

const A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-cccc-cccc-cccccccccccc";

describe("rubrique Discussions de l'administration : uniquement les échanges commencés", () => {
  it("aucun message → aucune discussion listée", () => {
    assert.deepEqual(conversationPairs([]), []);
  });

  it("toute discussion listée contient au moins un message", () => {
    const pairs = conversationPairs([msg(A, B, "2026-11-01T10:00:00Z"), msg(C, A, "2026-11-02T10:00:00Z")]);
    assert.equal(pairs.length, 2);
    for (const pair of pairs) assert.ok(pair.count >= 1, `discussion ${pair.key} sans message`);
  });

  it("les deux sens d'un même échange forment une seule discussion", () => {
    const pairs = conversationPairs([msg(A, B, "2026-11-01T10:00:00Z"), msg(B, A, "2026-11-01T11:00:00Z")]);
    assert.equal(pairs.length, 1);
    assert.equal(pairs[0].count, 2);
    assert.equal(pairs[0].lastPreview, "salut");
  });

  it("un message supprimé reste un échange commencé", () => {
    const pairs = conversationPairs([msg(A, B, "2026-11-01T10:00:00Z", { deleted_at: "2026-11-05T10:00:00Z" })]);
    assert.equal(pairs.length, 1);
    assert.equal(pairs[0].count, 1);
    assert.equal(pairs[0].lastPreview, "Message supprimé");
  });

  it("la plus récente est listée en premier", () => {
    const pairs = conversationPairs([
      msg(A, B, "2026-11-01T10:00:00Z"),
      msg(C, A, "2026-11-03T10:00:00Z"),
    ]);
    assert.equal(pairs[0].lastAt, "2026-11-03T10:00:00Z");
    assert.equal(pairs[1].lastAt, "2026-11-01T10:00:00Z");
  });
});
