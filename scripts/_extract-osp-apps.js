import fs from "fs";

const text = fs.readFileSync("data/osp-main.js", "utf8");
const idx = text.indexOf('S.webSettings={appId:"webSettings"');
console.log("webSettings at", idx);
console.log(text.slice(idx - 2500, idx + 1800));

const terms = ["appId:", "name:\"Network\"", "name:\"Log\"", "name:\"Users\"", "launchAsync", "ospInsight", "leftMenu", "applications"];
for (const term of terms) {
  let i = 0;
  let n = 0;
  while ((i = text.indexOf(term, i)) >= 0 && n < 8) {
    if (term === "appId:" || term === "launchAsync") {
      console.log("\n--", term, i, text.slice(Math.max(0, i - 40), i + 160));
    } else {
      console.log("\n--", term, i, text.slice(Math.max(0, i - 80), i + 220));
    }
    i += term.length;
    n += 1;
  }
}

const web = fs.readFileSync("data/web.js", "utf8");
const i2 = web.indexOf("Access Point Type");
console.log("\nweb Access Point Type", i2);
if (i2 >= 0) console.log(web.slice(i2 - 200, i2 + 800));

const i3 = web.indexOf("materialTypeEditor");
console.log("\nweb materialTypeEditor", i3);
if (i3 >= 0) console.log(web.slice(i3 - 100, i3 + 600));
