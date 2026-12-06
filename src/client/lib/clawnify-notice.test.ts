import { test } from "node:test";
import assert from "node:assert/strict";
import {
  dismissClawnifyNotice,
  CLAWNIFY_NOTICE_SEEN_KEY,
  CLAWNIFY_NOTICE_CARD_KEY,
} from "./clawnify-notice.ts";

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    map,
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

test("dismissClawnifyNotice marca as duas chaves de dispensa da lib", () => {
  const storage = fakeStorage();
  dismissClawnifyNotice(storage);
  // São exatamente as chaves que a lib lê em useCloneNotice
  // (read(key) === "1" dispensa o diálogo e esconde o card).
  assert.equal(storage.map.get(CLAWNIFY_NOTICE_SEEN_KEY), "1");
  assert.equal(storage.map.get(CLAWNIFY_NOTICE_CARD_KEY), "1");
});

test("dismissClawnifyNotice é idempotente e tolera storage indisponível", () => {
  const storage = fakeStorage();
  dismissClawnifyNotice(storage);
  dismissClawnifyNotice(storage);
  assert.equal(storage.map.size, 2);

  assert.doesNotThrow(() =>
    dismissClawnifyNotice({
      setItem() {
        throw new Error("denied");
      },
    }),
  );
  // Sem window (node) e sem storage passado: não faz nada, não quebra.
  assert.doesNotThrow(() => dismissClawnifyNotice(undefined));
});
