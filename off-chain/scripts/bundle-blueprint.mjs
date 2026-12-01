// Copy the Aiken blueprint (../blueprint/plutus.json, produced by
// `aiken build` in on-chain/) next to the off-chain sources so the
// compiled validators ship with the package. Run automatically via
// the prebuild/pretest npm hooks.
import { copyFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = join(here, "..", "..", "blueprint", "plutus.json");
const target = join(here, "..", "src", "blueprint.json");

if (!existsSync(source)) {
  console.error(
    `Blueprint not found at ${source}. Build it first: (cd ../on-chain && aiken build && cp plutus.json ../blueprint/plutus.json)`,
  );
  process.exit(1);
}
copyFileSync(source, target);
console.log(`Bundled blueprint -> ${target}`);
