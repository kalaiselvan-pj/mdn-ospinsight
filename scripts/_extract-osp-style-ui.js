import fs from "fs";

const files = ["data/web_webSettings.js", "data/web.js", "data/osp-main.js"];
const terms = [
  "setOspStyles",
  "getOspStyles",
  "getMIStyles",
  "OspStyles",
  "ospstyles",
  "T_osp",
  "styleEditor",
  "Style Editor",
  "fillcolorInput",
  "bordercolorInput",
  "colorInput",
  "widthInput",
  "renderEngine",
  "ArcGIS",
  "MapInfo",
  "ospCommon/T_",
  "defaultsByStyle",
  "getThemeDefaults",
  "iconColors"
];

for (const file of files) {
  if (!fs.existsSync(file)) continue;
  const src = fs.readFileSync(file, "utf8");
  console.log("\n########", file, src.length);
  for (const term of terms) {
    let index = 0;
    let count = 0;
    while ((index = src.indexOf(term, index)) >= 0 && count < 3) {
      console.log("\n====", file, term, count, "at", index, "====");
      console.log(src.slice(Math.max(0, index - 200), index + 1100));
      index += term.length;
      count += 1;
    }
    if (!count) console.log("missing", file, term);
  }
}
