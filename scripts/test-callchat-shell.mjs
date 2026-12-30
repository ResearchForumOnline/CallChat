// Optional offline DOM regression suite. Requires jsdom in the test environment.
import assert from "node:assert/strict";
import {test} from "node:test";
import {createRequire} from "node:module";
import {readFile} from "node:fs/promises";
const {JSDOM} = createRequire(import.meta.url)("jsdom");
const read = file => readFile(new URL("../client/community/" + file, import.meta.url), "utf8");
const shell = await read("callchat-shell.js");
const css = await read("callchat-shell.css");
const home = await read("home.html");
const profile = JSON.parse(await read("client-profile.community.json"));
const tick = () => new Promise(resolve => setImmediate(resolve));

async function fixture(t, options = {}) {
  const dom = new JSDOM(home, {
    url: "https://example.invalid/app/", runScripts: "outside-only", pretendToBeVisual: true
  });
  const w = dom.window;
  const d = w.document;
  t.after(() => w.close());
  const q = selector => d.querySelector(selector);
  const click = selector => q(selector).click();
  const audio = () => click('[data-kind="audio"]');
  const video = () => click('[data-kind="video"]');
  const open = () => click(".cc-check");
  const errors = [];
  w.addEventListener("error", e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  const requests = [], attempts = [], captures = [], contexts = [], queue = [];
  const timers = new Map();
  w.setTimeout = w.setInterval = (callback, ms) => {
    const key = Symbol();
    timers.set(key, {ms, callback});
    return key;
  };
  w.clearTimeout = w.clearInterval = key => timers.delete(key);
  const advance = ms => {
    const jobs = [...timers.values()].filter(item => item.ms === ms);
    assert.equal(jobs.length, 1);
    jobs[0].callback();
  };
  w.fetch = async (endpoint, init) => {
    requests.push({endpoint, init});
    if (options.offline) throw new Error("offline");
    return {ok: !options.missing, json: () => options.stall ? new Promise(() => {}) : options.profile || profile};
  };
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new w.Event("close")); };
  w.HTMLMediaElement.prototype.play = options.play || (() => Promise.resolve());
  w.HTMLMediaElement.prototype.pause = () => {};
  w.isSecureContext = !options.insecure;
  const capture = (...kinds) => {
    const stream = new w.EventTarget();
    const tracks = kinds.map(kind => Object.assign(new w.EventTarget(), {
      kind, readyState: "live", muted: false, stopped: 0,
      stop() { this.stopped++; this.readyState = "ended"; }
    }));
    stream.getTracks = () => tracks;
    captures.push(...tracks);
    return stream;
  };
  if (!options.unsupported) w.navigator.mediaDevices = {
    getUserMedia: async constraints => {
      attempts.push({...constraints});
      return queue.length ? queue.shift()() : capture(constraints.audio ? "audio" : "video");
    }
  };
  if (!options.noContext) w.AudioContext = class {
    constructor() {
      this.state = options.resume ? "suspended" : "running";
      this.resume = options.resume;
      this.closes = this.disconnects = 0;
      contexts.push(this);
    }
    createMediaStreamSource() {
      return {
        connect: node => { this.target = node; },
        disconnect: () => { this.disconnects++; }
      };
    }
    createAnalyser() {
      return this.analyser = {
        getByteTimeDomainData: data => data.fill(192),
        disconnect: () => { this.disconnects++; }
      };
    }
    async close() { this.closes++; }
  };
  const style = d.createElement("style");
  style.textContent = css;
  d.head.append(style);
  if (d.readyState === "loading") await new Promise(resolve => d.addEventListener("DOMContentLoaded", resolve, {once: true}));
  w.eval(shell);
  w.eval(shell);
  await tick();
  const event = (node, name) => node.dispatchEvent(new w.Event(name));
  const status = () => q('[role="status"]').textContent;
  const released = () => {
    assert.ok(captures.every(track => track.stopped === 1), "each track released once");
    assert.ok(contexts.every(context => context.closes === 1 && context.disconnects === 2));
    assert.equal(timers.size, 0);
    if (q("video")) {
      assert.ok(!q("video").srcObject && q("video").hidden);
      assert.ok(q("meter").hidden && q("meter").value === 0);
    }
  };
  return {w, d, q, click, audio, video, open, status, advance, queue, capture, captures, attempts, requests, contexts, event, released};
}

test("single responsive bar on a stalled profile, bounded fallback and no device request", async t => {
  const f = await fixture(t, {stall: true});
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].endpoint, "client-profile.json");
  assert.equal(f.d.querySelectorAll("#callchat-command-bar").length, 1);
  f.open();
  f.advance(2500);
  await tick();
  assert.ok(f.requests[0].init.signal.aborted);
  assert.equal(f.d.querySelectorAll(".cc-command").length, 6);
  assert.equal(f.attempts.length, 0);
  f.released();
});

test("configured, offline and missing profiles retain the command surface", async t => {
  for (const options of [{}, {offline: true}, {missing: true}]) {
    const f = await fixture(t, options);
    assert.equal(f.requests.length, 1);
    assert.equal(f.q(".cc-brand small").textContent, "Community");
    assert.equal(f.w.getComputedStyle(f.q("#callchat-command-bar")).position, "fixed");
    const links = [...f.d.querySelectorAll(".cc-command")];
    assert.deepEqual(links.map(link => link.title), ["Home", "Shield", "Calls", "Account", "Help", "Source"]);
    assert.ok(links.every(link => link.target === "_blank" && link.rel.includes("noopener") &&
      link.protocol === "https:" && link.getAttribute("aria-label") === link.title));
    f.released();
  }
});

test("profile labels remain text and invalid links use command-specific defaults", async t => {
  const label = "<b>My workspace</b>";
  const f = await fixture(t, {profile: {label, calls: null, home: "tenant/", help: " "}});
  assert.equal(f.q(".cc-brand small").textContent, label);
  assert.equal(f.q(".cc-brand small b"), null);
  assert.equal(f.q(".cc-brand").href, "https://example.invalid/app/tenant/");
  assert.equal(f.q('[title="Calls"]').href, profile.calls);
  assert.equal(f.q('[title="Help"]').href, profile.help);
});

test("insecure and unavailable contexts never request access", async t => {
  for (const [options, message] of [[{insecure: true}, /HTTPS/], [{unsupported: true}, /unavailable/]]) {
    const f = await fixture(t, options);
    f.open();
    f.video();
    assert.equal(f.attempts.length, 0);
    assert.match(f.status(), message);
    f.released();
  }
});

test("a blocked, busy or missing device gives a specific recovery action and allows retry", async t => {
  const f = await fixture(t);
  f.open();
  for (const [name, message] of [["NotAllowedError", /site and system/], ["NotReadableError", /Close other/],
    ["NotFoundError", /Connect/], ["UnknownError", /Verify/]]) {
    f.queue.push(() => Promise.reject({name}));
    f.video();
    await tick();
    assert.match(f.status(), message);
    f.released();
  }
  f.video();
  await tick();
  assert.match(f.status(), /Local preview/);
  f.click(".cc-done");
  f.released();
});

test("video to audio releases camera, shows a level and never connects a speaker", async t => {
  const f = await fixture(t);
  f.open();
  f.video();
  await tick();
  assert.ok(f.q("video").muted && f.q("video").srcObject);
  f.audio();
  await tick();
  assert.deepEqual(f.attempts, [{audio: false, video: true}, {audio: true, video: false}]);
  assert.equal(f.captures[0].stopped, 1);
  assert.equal(f.contexts[0].target, f.contexts[0].analyser);
  f.advance(80);
  assert.equal(f.q("meter").value, 0.5);
  f.audio();
  f.released();
});

test("late permission cannot revive a cancelled test or stop a newer one", async t => {
  const f = await fixture(t);
  f.open();
  let grant;
  f.queue.push(() => new Promise(resolve => { grant = resolve; }));
  f.video();
  f.advance(30000);
  assert.match(f.status(), /timed out/);
  f.audio();
  await tick();
  grant(f.capture("video", "audio"));
  await tick();
  assert.deepEqual(f.captures.map(track => track.stopped), [0, 1, 1]);
  assert.match(f.status(), /level meter/);
  f.audio();
  f.released();
});

test("late playback failure and late audio startup cannot replace current status", async t => {
  let reject, resume;
  const f = await fixture(t, {
    play: () => new Promise((_, fail) => { reject = fail; }),
    resume: () => new Promise(resolve => { resume = resolve; })
  });
  f.open();
  f.video();
  await tick();
  f.audio();
  await tick();
  reject(new Error("closed"));
  f.click(".cc-done");
  resume();
  await tick();
  assert.equal(f.status(), "");
  f.released();
});

test("failed playback, failed audio, unavailable meter and wrong-kind tracks are released", async t => {
  for (const [options, audio] of [[{play: () => Promise.reject()}, false],
    [{resume: () => Promise.reject()}, true], [{noContext: true}, true]]) {
    const f = await fixture(t, options);
    f.open();
    if (audio) f.audio(); else f.video();
    await tick();
    assert.match(f.status(), /level|preview/);
    f.released();
    f.queue.push(() => f.capture("audio"));
    f.video();
    await tick();
    assert.match(f.status(), /No active device/);
    f.released();
  }
});

test("input interruption, restoration and disconnect update the active test only", async t => {
  const f = await fixture(t);
  f.open();
  f.video();
  await tick();
  const old = f.captures[0];
  old.muted = true;
  f.event(old, "mute");
  assert.match(f.status(), /paused/);
  old.muted = false;
  f.event(old, "unmute");
  assert.match(f.status(), /preview/);
  f.event(old, "ended");
  assert.match(f.status(), /disconnected/);
  f.released();
  f.audio();
  await tick();
  f.event(old, "ended");
  assert.match(f.status(), /level meter/);
  f.click(".cc-done");
  f.released();
});

test("cleanup on close, cancel, hidden, pagehide, removal, stream loss and deadline", async t => {
  for (const exit of [
    f => f.q("dialog").close(), f => f.event(f.q("dialog"), "cancel"),
    f => { Object.defineProperty(f.d, "hidden", {value: true}); f.event(f.d, "visibilitychange"); },
    f => f.event(f.w, "pagehide"), f => f.q("#callchat-command-bar").remove(),
    f => f.event(f.q("video").srcObject, "inactive"), f => f.advance(30000)
  ]) {
    const f = await fixture(t);
    f.open();
    f.video();
    await tick();
    exit(f);
    await tick();
    f.released();
  }
});

test("two windows stay independent over 100 alternating device cycles", async t => {
  const a = await fixture(t), b = await fixture(t);
  a.open();
  b.open();
  b.video();
  await tick();
  for (let i = 0; i < 100; i++) {
    a.audio();
    await tick();
    a.video();
    await tick();
    a.video();
    a.released();
    assert.equal(b.captures[0].stopped, 0);
  }
  assert.equal(a.captures.length, 200);
  assert.equal(a.contexts.length, 100);
  b.click(".cc-done");
  b.released();
});
