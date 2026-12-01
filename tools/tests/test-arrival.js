// jsdom checks for the staggered workday arrival (Agent Office, 2026-12-01).
// Run: node tools/tests/test-arrival.js
// On first load the crew walks in from the floor edges, staggered over
// ~4s, instead of materializing at their desks. Reduced motion places
// everyone at once. The Conductor auto-card at 1.4s is untouched.
// Phone-width rendering is verified in the live browser after deploy.
//
// Notes: this jsdom build has no matchMedia, so the harness stubs it.
// The page script uses top-level `const`, which does not land on
// `window`, so state is reached via window.eval. In jsdom all offsets
// are 0, so every desk home collapses to {x:0, y:52} and every lane to
// y=97; the test asserts against charHome()/laneY() instead of pixels.
const fs = require("fs");
const { JSDOM } = require("/home/hatch/workspace/i-hate-trains/node_modules/jsdom");
const html = fs.readFileSync("/home/hatch/workspace/agent-office-shareable/index.html", "utf8");

function boot(reduced) {
  return new JSDOM(html, {
    runScripts: "dangerously",
    pretendToBeVisual: true,
    url: "https://agent-office-tawny.vercel.app/",
    beforeParse(window) {
      window.matchMedia = (q) => ({
        matches: reduced ? q.indexOf("prefers-reduced-motion") !== -1 : false,
        media: q,
        addEventListener() {}, removeEventListener() {},
        addListener() {}, removeListener() {},
      });
    },
  });
}

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log("ok   - " + name); }
  else { fail++; console.log("FAIL - " + name); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // ---- animated path (default) ----
  const dom = boot(false);
  const { window } = dom;
  const { document } = window;
  const js = (code) => window.eval(code);
  const n = js("AGENTS.length");
  const ids = js("AGENTS.map(a => a.id)");
  const home = (id) => js(`charHome("${id}")`);
  const charEl = (id) => document.querySelector(`#chars .char`);

  check("script booted (state exists)", js("typeof state === 'object'"));
  check("crew size is sane", n >= 16);
  check("arrival is active right after boot", js("arrivalActive") === true);
  check("arrival runs once (flag set)", js("arrivalDone") === true);

  // Every character is parked offscreen at a floor edge, in a lane.
  let parked = 0;
  ids.forEach((id) => {
    const c = js(`chars["${id}"]`);
    const h = home(id);
    const lane = js(`laneY(state["${id}"].agent.zone)`);
    if (c && c.style.left === "-70px" && parseFloat(c.style.top) === lane) parked++;
  });
  check("all characters parked offscreen at boot (" + parked + "/" + n + ")", parked === n);
  check("nobody is away during arrival", js("AGENTS.every(a => !state[a.id].away)"));

  // The stagger is real: the first character is already walking, the last is still parked.
  await sleep(600);
  const firstWalking = js(`state["${ids[0]}"].walking`) === true;
  const lastParked = js(`chars["${ids[n - 1]}"].style.left`) === "-70px" &&
    js(`state["${ids[n - 1]}"].walking`) === false;
  check("first character walks first", firstWalking);
  check("last character still parked at 600ms", lastParked);

  // wander() is gated while the crew walks in.
  const awayBefore = js("AGENTS.filter(a => state[a.id].away).length");
  js("wander()");
  check("wander() during arrival moves nobody", js("AGENTS.filter(a => state[a.id].away).length") === awayBefore);

  // Wait for the last walk to finish (last start + 3.5s walk + margin),
  // but check before the 9s rotate tick can move anyone.
  const step = Math.max(120, Math.round(4000 / Math.max(n, 1)));
  const doneAt = (n - 1) * step + 3500;
  await sleep(Math.max(0, doneAt - 600 + 500));
  check("arrival finished (flag cleared)", js("arrivalActive") === false);
  let homeCount = 0;
  ids.forEach((id) => {
    const c = js(`chars["${id}"]`);
    const h = home(id);
    if (c && parseFloat(c.style.left) === h.x && parseFloat(c.style.top) === h.y &&
      js(`state["${id}"].walking`) === false) homeCount++;
  });
  check("everyone home after arrival (" + homeCount + "/" + n + ")", homeCount === n);
  check("still nobody away after arrival", js("AGENTS.every(a => !state[a.id].away)"));

  // A later hire walks in through the normal path, not the boot arrival.
  const before = js("AGENTS.length");
  js("hireNext()");
  check("hireNext adds one agent without throwing", js("AGENTS.length") === before + 1);
  const hiredId = js("AGENTS[AGENTS.length - 1].id");
  const hiredHome = home(hiredId);
  const hiredEl = js(`chars["${hiredId}"]`);
  check("new hire is at their desk immediately (no re-arrival)",
    hiredEl && parseFloat(hiredEl.style.left) === hiredHome.x &&
    parseFloat(hiredEl.style.top) === hiredHome.y);
  check("arrival flag stays done after a hire", js("arrivalDone") === true && js("arrivalActive") === false);
  dom.window.close();

  // ---- reduced-motion path ----
  const dom2 = boot(true);
  const w2 = dom2.window;
  const js2 = (code) => w2.eval(code);
  const n2 = js2("AGENTS.length");
  check("reduced motion: script booted", js2("typeof state === 'object'"));
  check("reduced motion: no arrival walk", js2("arrivalActive") === false);
  let homeCount2 = 0;
  js2("AGENTS.map(a => a.id)").forEach((id) => {
    const c = js2(`chars["${id}"]`);
    const h = js2(`charHome("${id}")`);
    if (c && parseFloat(c.style.left) === h.x && parseFloat(c.style.top) === h.y) homeCount2++;
  });
  check("reduced motion: everyone at their desk at boot (" + homeCount2 + "/" + n2 + ")",
    homeCount2 === n2);
  dom2.window.close();

  console.log("\n" + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log("HARNESS ERROR", e); process.exit(1); });
