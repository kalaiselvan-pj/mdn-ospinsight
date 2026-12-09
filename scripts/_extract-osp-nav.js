import fs from "fs";

const files = {
  main: fs.readFileSync("data/osp-main.js", "utf8"),
  web: fs.readFileSync("data/web.js", "utf8"),
  settings: fs.readFileSync("data/web_webSettings.js", "utf8")
};

function around(text, term, before = 80, after = 500, times = 3) {
  let index = 0;
  let count = 0;
  while ((index = text.indexOf(term, index)) >= 0 && count < times) {
    console.log("\n====", term, count, "at", index, "====");
    console.log(text.slice(Math.max(0, index - before), index + after));
    index += term.length;
    count += 1;
  }
  if (!count) console.log("missing", term);
}

const terms = [
  "Default Types",
  "Default Attributes",
  "Alarm Viewer",
  "Field Notes",
  "Access Point Type",
  "PON Splitter Type",
  "leftNav",
  "left-nav",
  "moduleName",
  "\"Settings\"",
  "\"Types\"",
  "\"Themes\"",
  "\"Map\"",
  "materialscontroller",
  "materialTypes"
];

for (const [name, text] of Object.entries(files)) {
  console.log("\n########", name);
  for (const term of terms) around(text, term, 50, 350, 2);
}
