import fs from "fs";

const files = [
  "data/js_webSettings.70d2d45bafb3ea6ca0a9.build.js",
  "data/web_webSettings.js",
  "data/osp-main.js",
  "data/web.js"
];

const terms = [
  "getCustomStylesByType",
  "getCustomStyleTableFields",
  "saveCustomStyles",
  "customstyles",
  "Custom Styles",
  "customobjid",
  "customobjdefid",
  "T_customObj",
  "T_customStyle",
  "htmlTemplate:\"webSettings",
  "title:\"Custom",
  "setCustomObjTypeStyle"
];

for (const file of files) {
  if (!fs.existsSync(file)) continue;
  const src = fs.readFileSync(file, "utf8");
  console.log("\n########", file, src.length);
  for (const term of terms) {
    let index = 0;
    let count = 0;
    while ((index = src.indexOf(term, index)) >= 0 && count < 2) {
      console.log("\n====", term, count, "at", index, "====");
      console.log(src.slice(Math.max(0, index - 250), index + 1600));
      index += term.length;
      count += 1;
    }
    if (!count) console.log("missing", term);
  }
  const templates = [...src.matchAll(/htmlTemplate:"([^"]+)"/g)].map((m) => m[1]);
  if (templates.length) console.log("TEMPLATES", [...new Set(templates)].join("\n"));
  const titles = [...src.matchAll(/title:"([^"]{0,80})"/g)].map((m) => m[1]);
  if (titles.length) console.log("TITLES", [...new Set(titles)].join("\n"));
}
