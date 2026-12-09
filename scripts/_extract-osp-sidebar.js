import fs from "fs";

const web = fs.readFileSync("data/web.js", "utf8");

const terms = [
  "Default Type",
  "Default Attribute",
  "sidebar",
  "SideBar",
  "leftPanel",
  "\"Types\"",
  "Types",
  "materialType",
  "Access Point Type",
  "Term Point Type",
  "nodes:",
  "text:\"Settings\"",
  "text:'Settings'",
  "id:\"settings\"",
  "Field Notes",
  "Alarm Viewer",
  "Themes"
];

for (const term of terms) {
  let i = 0;
  let n = 0;
  while ((i = web.indexOf(term, i)) >= 0 && n < 2) {
    console.log("\n====", term, n, i, "====");
    console.log(web.slice(Math.max(0, i - 70), i + 420));
    i += term.length;
    n += 1;
  }
  if (!n) console.log("missing", term);
}
