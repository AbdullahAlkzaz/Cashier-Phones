// @ts-nocheck
#!/usr/bin/env node
/**
 * Adds Lucide icons to apps/mobile/src/components/iconData.ts.
 *
 *   mkdir -p /tmp/icongen && cd /tmp/icongen && npm i lucide-static @resvg/resvg-js
 *   NODE_PATH=/tmp/icongen/node_modules node apps/mobile/scripts/add-icons.cjs scan-barcode trash-2 ...
 *
 * Each icon is drawn as a 96px black stroke on a transparent background (the same as the
 * existing ones); the Icon component tints it. Names already in iconData.ts are skipped.
 */
const fs = require("fs");
const path = require("path");
const { Resvg } = require("@resvg/resvg-js");
const lucideDir = path.join(path.dirname(require.resolve("lucide-static/package.json")), "icons");
const target = path.join(__dirname, "../src/components/iconData.ts");

const names = process.argv.slice(2);
if (names.length === 0) {
  console.log("usage: add-icons.cjs <lucide-name> [...]");
  process.exit(1);
}
let source = fs.readFileSync(target, "utf8");
const marker = "} as const;\n\nexport type IconName";
if (source.split(marker).length !== 2) {
  console.error("iconData.ts has an unexpected shape; nothing changed.");
  process.exit(1);
}
let entries = "";
for (const name of names) {
  if (source.includes(`  "${name}": "data:image/png`)) {
    console.log("exists: " + name);
    continue;
  }
  const file = path.join(lucideDir, name + ".svg");
  if (!fs.existsSync(file)) {
    console.error("not a Lucide icon: " + name);
    process.exit(1);
  }
  const svg = fs.readFileSync(file, "utf8").replace(/currentColor/g, "#000000");
  const png = new Resvg(svg, { fitTo: { mode: "width", value: 96 }, background: "rgba(0,0,0,0)" }).render().asPng();
  entries += `  "${name}": "data:image/png;base64,${png.toString("base64")}",\n`;
  console.log("added: " + name);
}
if (entries) fs.writeFileSync(target, source.replace(marker, entries + marker));
