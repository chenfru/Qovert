import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const bundle = readFileSync(new URL("../assets/index-DC_N9epc.js", import.meta.url), "utf8");

describe("published 1.0.11 bundle P0 patches", () => {
  it("unwraps double-encoded mission_text before reading he/en/difficulty", () => {
    expect(bundle).toContain('if(typeof n=="string")n=JSON.parse(n)');
  });

  it("sends fill_room_missions mission_text as an object", () => {
    expect(bundle).toContain("p_offers:(a||[]).map");
  });

  it("does not seed standard games from the home concept catalog", () => {
    expect(bundle).not.toContain('Id("משחקים בבית")');
  });

  it("does not replace a dealt mission list with an empty parse result", () => {
    expect(bundle).toContain("records:G.length?G:t.records");
  });

  it("hides the concept badge unless the room has concept text", () => {
    expect(bundle).toContain('n.conceptText&&String(n.conceptText).trim()&&y.jsx("span",{className:"concept-flag"');
  });
});

