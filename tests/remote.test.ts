import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { center, fillFactor, scrollFor, spread, twoFingers, zoomBy } from "../client/src/lib/gestures.ts";
import { commands, createKeys, mods, runCommand, searchCommands } from "../client/src/lib/keys.ts";

function fakeMac(viewOnly = false) {
  const log: string[] = [];
  return {
    log,
    viewOnly,
    sendKey(keysym: number, _code?: string, down?: boolean) {
      const key = keysym.toString(16);
      log.push(...(down === undefined ? [`+${key}`, `-${key}`] : [(down ? "+" : "-") + key]));
    },
  };
}
const CMD = "ffe9";
const SHIFT = "ffe1";

describe("remote keys", () => {
  test("every shortcut sends its own keys and releases them in reverse", () => {
    const expected: Record<string, string> = {
      "⌘Z": "7a",
      "⇧⌘Z": "7a",
      "⌘X": "78",
      "⌘C": "63",
      "⌘V": "76",
      "⌘A": "61",
      "⌘F": "66",
      "⌘S": "73",
      "⌘T": "74",
      "⌘W": "77",
      "⌘⇥": "ff09",
      "⌘M": "6d",
      "⌘H": "68",
      "⇧⌘4": "34",
      "⇧⌘5": "35",
      "⌘Q": "71",
      Home: "ff50",
      End: "ff57",
      PgUp: "ff55",
      PgDn: "ff56",
      F1: "ffbe",
      F12: "ffc9",
    };
    for (const [keys, key] of Object.entries(expected)) {
      const mac = fakeMac();
      const command = commands.find((c) => c.keys === keys);
      assert.ok(command, keys);
      runCommand(createKeys(mac), command);
      const held = keys.startsWith("⇧⌘") ? [CMD, SHIFT] : keys.startsWith("⌘") ? [CMD] : [];
      assert.deepEqual(
        mac.log,
        [...held.map((k) => `+${k}`), `+${key}`, `-${key}`, ...held.toReversed().map((k) => `-${k}`)],
        keys,
      );
    }
    assert.equal(commands.filter((c) => /^F\d+$/.test(c.keys)).length, 12);
    assert.equal(new Set(commands.map((c) => c.keys)).size, commands.length);
  });

  test("sends nothing at all while watching", () => {
    const mac = fakeMac(true);
    const keys = createKeys(mac);
    for (const command of commands) runCommand(keys, command);
    keys.type("aB\n");
    keys.press(0xff0d);
    keys.toggle(mods["⌘"]);
    keys.release();
    assert.deepEqual(mac.log, []);
    assert.equal(keys.held.size, 0);
  });

  test("lets go of held modifiers when control ends", () => {
    const mac = fakeMac();
    const keys = createKeys(mac);
    keys.toggle(mods["⌘"]);
    keys.press(0x63, [mods["⌘"]]);
    keys.release();
    mac.viewOnly = true;
    keys.press(0x63);
    assert.deepEqual(mac.log, [`+${CMD}`, "+63", "-63", `-${CMD}`]);
  });

  test("types live with Shift where a keyboard needs it", () => {
    const mac = fakeMac();
    createKeys(mac).type("aB!\r\né€");
    assert.deepEqual(mac.log, [
      "+61",
      "-61",
      `+${SHIFT}`,
      "+42",
      "-42",
      `-${SHIFT}`,
      `+${SHIFT}`,
      "+21",
      "-21",
      `-${SHIFT}`,
      "+ff0d",
      "-ff0d",
      "+e9",
      "-e9",
      "+10020ac",
      "-10020ac",
    ]);
  });

  test("finds actions by name, purpose, key and Spanish word", () => {
    const first = (query: string) => searchCommands(query)[0]?.keys;
    assert.equal(first("undo"), "⌘Z");
    assert.equal(first("close"), "⌘W");
    assert.deepEqual(
      searchCommands("screenshot").map((c) => c.keys),
      ["⇧⌘4", "⇧⌘5"],
    );
    assert.equal(first("cmd shift z"), "⇧⌘Z");
    assert.equal(first("cmd+s"), "⌘S");
    assert.equal(first("cmd z"), "⌘Z");
    assert.equal(first("⌘q"), "⌘Q");
    assert.equal(first("f1"), "F1");
    assert.equal(first("página abajo"), "PgDn");
    assert.equal(first("COPIAR"), "⌘C");
    assert.deepEqual(searchCommands("nothing like this"), []);
    assert.equal(searchCommands("  ").length, commands.length);
  });
});

describe("remote gestures", () => {
  test("two fingers on the trackpad scroll or pinch, never both", () => {
    assert.equal(twoFingers(2, 3), null);
    assert.equal(twoFingers(6, -2), "scroll");
    assert.equal(twoFingers(5, 10), "pinch"); // One finger rests, the other moves.
    assert.equal(twoFingers(0, -9), "pinch");
  });

  const touches = (...points: [number, number][]) =>
    points.map(([clientX, clientY]) => ({ clientX, clientY }));

  test("a pinch changes the spread but not the centre, so it never scrolls", () => {
    const before = touches([100, 100], [200, 100]);
    const pinched = touches([50, 100], [250, 100]);
    const scrolled = touches([100, 140], [200, 140]);
    assert.deepEqual(center(before), center(pinched));
    assert.equal(spread(pinched) / spread(before), 2);
    assert.equal(spread(scrolled), spread(before));
    assert.deepEqual(center(scrolled), { x: 150, y: 140 });
    assert.equal(spread(touches([1, 1])), 0);
  });

  test("zoom stays between Fit and the maximum", () => {
    assert.deepEqual(zoomBy(1, 2), { factor: 2, mode: "Zoom" });
    assert.deepEqual(zoomBy(1.2, 0.5), { factor: 1, mode: "Fit" });
    assert.equal(zoomBy(6, 9).factor, 8);
    assert.deepEqual(zoomBy(2, 0), { factor: 2, mode: "Zoom" });
    assert.deepEqual(zoomBy(2, Number.NaN), { factor: 2, mode: "Zoom" });
    assert.equal(fillFactor({ x: 400, y: 400 }, { x: 1600, y: 1000 }), 1.6);
  });

  test("keeps the point between the fingers in place", () => {
    const fit = { frame: 400, picture: 400, focus: 100 };
    assert.equal(scrollFor(0, fit, { frame: 400, picture: 800, focus: 100 }), 100);
    // The fingers moved 30 points as well, and the picture follows.
    assert.equal(scrollFor(100, { ...fit, picture: 800 }, { frame: 400, picture: 800, focus: 130 }), 70);
    // Centred below its frame's height until it has grown past it.
    assert.equal(
      scrollFor(0, { frame: 600, picture: 200, focus: 300 }, { frame: 600, picture: 800, focus: 300 }),
      100,
    );
    assert.equal(scrollFor(300, { ...fit, picture: 800 }, fit), 0);
    assert.equal(scrollFor(0, fit, { frame: 400, picture: 800, focus: -900 }), 400);
  });
});
