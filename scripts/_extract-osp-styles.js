import fs from "fs";

const files = ["data/osp-main.js", "data/web.js", "data/web_webSettings.js"];
const terms = [
  "OSPI Style",
  "OSPI Styles",
  "ospstyles",
  "ospStyles",
  "mistyles",
  "miStyles",
  "getOspStyle",
  "getOSPStyles",
  "saveOspStyle",
  "saveOSPStyles",
  "setXObjectStyle",
  "getXObjectStyle",
  "ArcMap",
  "MapInfo",
  "styleType",
  "fillColor",
  "lineColor",
  "strokeColor",
  "WebSettingsWs/osp",
  "ospstyle",
  "OspStyle"
];

function around(src, name, term, before = 80, after = 900, times = 2) {
  let index = 0;
  let count = 0;
  while ((index = src.indexOf(term, index)) >= 0 && count < times) {
    console.log("\n====", name, term, count, "====");
    console.log(src.slice(Math.max(0, index - before), index + after));
    index += term.length;
    count += 1;
  }
  if (!count) console.log("missing", name, term);
}

for (const file of files) {
  if (!fs.existsSync(file)) continue;
  const src = fs.readFileSync(file, "utf8");
  console.log("\n########", file, src.length);
  for (const term of terms) around(src, file, term, 80, 800, 2);
}
