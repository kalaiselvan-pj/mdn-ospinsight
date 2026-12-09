import fs from "fs";

const main = fs.readFileSync("data/osp-main.js", "utf8");

function around(term, before = 400, after = 1200, times = 4) {
  let index = 0;
  let count = 0;
  while ((index = main.indexOf(term, index)) >= 0 && count < times) {
    console.log("\n====", JSON.stringify(term), count, "at", index, "====");
    console.log(main.slice(Math.max(0, index - before), index + after));
    index += term.length;
    count += 1;
  }
  if (!count) console.log("missing", term);
}

for (const term of [
  "additionalModules",
  "dataset.appId",
  "appId",
  "webSettings",
  "Web Settings",
  "fa-cogs",
  "fa-cog",
  "home/T_main",
  "id:\"types\"",
  "id:'types'",
  "text:\"Types\"",
  "text:'Types'"
]) around(term, 200, 900, 2);

console.log("\n==== icon: around 308793 ====");
console.log(main.slice(308500, 310400));
