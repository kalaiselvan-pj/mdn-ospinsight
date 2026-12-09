import fs from "fs";

const files = ["data/web.js", "data/web_webSettings.js", "data/osp-main.js"];
const terms = [
  "using mistyle",
  "using ospstyle",
  "Using MIStyle",
  "Using OSPStyle",
  "use MIStyle",
  "use OSPStyle",
  "mistyle",
  "miStyle",
  "MIStyle",
  "ospstyle",
  "OSPStyle",
  "getMIStyles",
  "setOspStyles",
  "network.render",
  "render:",
  "Use MI",
  "Use OSP",
  "MapInfo",
  "spectrum"
];

for (const file of files) {
  const src = fs.readFileSync(file, "utf8");
  console.log("\n########", file, src.length);
  for (const term of terms) {
    let index = 0;
    let count = 0;
    while ((index = src.indexOf(term, index)) >= 0 && count < 3) {
      console.log("\n====", file, JSON.stringify(term), count, "at", index, "====");
      console.log(src.slice(Math.max(0, index - 250), index + 1100));
      index += term.length;
      count += 1;
    }
  }
}
