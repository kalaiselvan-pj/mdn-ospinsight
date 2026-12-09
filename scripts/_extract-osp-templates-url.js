import fs from "fs";

const files = ["data/osp-main.js", "data/web.js", "data/web_webSettings.js"];
const terms = [
  "getTemplateAsync",
  "templates/",
  "T_styleEditorControl",
  "T_themePolygonStyles",
  "T_themeLineStyles",
  "T_customStyle",
  "customStyles",
  "CustomStyle",
  "ospStyleEditor",
  "defaultStylesControl",
  "miStyle",
  "getMIStyles",
  "title:\"OSPI",
  "title:\"Style",
  "OSPI Styles"
];

for (const file of files) {
  const src = fs.readFileSync(file, "utf8");
  console.log("\n########", file);
  for (const term of terms) {
    let index = 0;
    let count = 0;
    while ((index = src.indexOf(term, index)) >= 0 && count < 2) {
      console.log("\n====", term, count, "====");
      console.log(src.slice(Math.max(0, index - 150), index + 900));
      index += term.length;
      count += 1;
    }
    if (!count) console.log("missing", term);
  }
}
