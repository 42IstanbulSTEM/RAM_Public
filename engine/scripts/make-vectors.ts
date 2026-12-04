// Regenerates vectors/physics.json. Run after any physics change:
//   node scripts/make-vectors.ts
import { writeFileSync } from "node:fs";
import { makeVectors } from "../test/vectors.ts";

const out = new URL("../vectors/physics.json", import.meta.url);
writeFileSync(out, JSON.stringify(makeVectors()) + "\n");
console.log(`wrote ${out.pathname}`);
