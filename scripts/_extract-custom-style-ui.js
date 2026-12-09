import fs from "fs";

const files = ["data/web_webSettings.js", "data/web.js", "data/osp-main.js"];
const terms = [
  "getCustomStylesByType",
  "getCustomStyleTableFields",
  "saveCustomStyles",
  "customobjid",
  "T_custom",
  "Custom Styles",
  "custom style",
  "htmlTemplate:\"webSettings",
  "htmlTemplate:\"web/",
  "title:\"Custom",
  "title:\"OSPI",
  "setOspStyles("
];

for (const file of files) {
  const src = fs.readFileSync(file, "utf8");
  console.log("\n########", file);
  for (const term of terms) {
    let index = 0;
    let count = 0;
    while ((index = src.indexOf(term, index)) >= 0 && count < 3) {
      console.log("\n====", term, count, "====");
      console.log(src.slice(Math.max(0, index - 200), index + 1200));
      index += term.length;
      count += 1;
    }
  }
}

const src = fs.readFileSync("data/web_webSettings.js", "utf8");
const matches = [...src.matchAll(/htmlTemplate:"([^"]+)"/g)].map((m) => m[1]);
console.log("\nTEMPLATES", [...new Set(matches)].join("\n"));
const titles = [...src.matchAll(/title:"([^"]{0,80})"/g)].map((m) => m[1]);
console.log("\nTITLES", [...new Set(titles)].join("\n"));
