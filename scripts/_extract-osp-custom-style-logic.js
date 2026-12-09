import fs from "fs";

const src = fs.readFileSync("data/js_webSettings.70d2d45bafb3ea6ca0a9.build.js", "utf8");
const terms = [
  "loadNewStyle",
  "removeItemAsync",
  "saveDetailsAsync",
  "getObjectTypeDetails",
  "selectDefaults",
  "setValueSelect",
  "refreshDetails",
  "addBtn",
  "saveBtn",
  "outlinedBtn",
  "checkOrder",
  "GetFieldsByXType"
];

for (const term of terms) {
  let index = 0;
  let count = 0;
  while ((index = src.indexOf(term, index)) >= 0 && count < 2) {
    console.log("\n====", term, count, "at", index, "====");
    console.log(src.slice(Math.max(0, index - 180), index + 1800));
    index += term.length;
    count += 1;
  }
  if (!count) console.log("missing", term);
}
