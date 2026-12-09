import fs from "fs";

const files = ["data/web.js", "data/osp-main.js", "data/web_webSettings.js"];
const terms = ["colorPicker", "ColorPicker", "paletteColors", "web/T_color", "T_colorPicker"];

for (const file of files) {
  const src = fs.readFileSync(file, "utf8");
  for (const term of terms) {
    let index = 0;
    let count = 0;
    while ((index = src.indexOf(term, index)) >= 0 && count < 2) {
      console.log("\n====", file, term, count, "at", index, "====");
      console.log(src.slice(Math.max(0, index - 80), index + 1600));
      index += term.length;
      count += 1;
    }
  }
}
