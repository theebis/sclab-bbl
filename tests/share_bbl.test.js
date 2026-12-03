const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("share_bbl encodes and decodes 17-player squad hash losslessly", () => {
  const ctx = {
    window: {},
    location: { hash: "", origin: "https://sclab.live", pathname: "/" },
    btoa: (s) => Buffer.from(s, "binary").toString("base64"),
    atob: (s) => Buffer.from(s, "base64").toString("binary")
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "share_bbl.js"), "utf8"), ctx);
  const S = ctx.window.SCLabShare;

  const ids = {};
  for (let i = 1; i <= 17; i++) ids[i] = true;
  const code = S.encodeSquad({ ids, captainId: 5, vcId: 2, emergencies: { 14: true, 16: true } });
  assert.ok(code.length > 10 && !/[+/=]/.test(code), "URL-safe base64");

  const dec = S.decodeHash(`#s=${code}`);
  assert.equal(dec.ids.length, 17);
  assert.equal(dec.c, 5);
  assert.equal(dec.v, 2);
  assert.deepEqual([...dec.e], [14, 16]);
  assert.equal(S.decodeHash("#market"), null);
});
