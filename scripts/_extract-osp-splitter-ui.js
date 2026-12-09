import fs from "fs";

const files = {
  settings: "data/web_webSettings.js",
  web: "data/web.js",
  main: "data/osp-main.js"
};

function around(text, term, before = 80, after = 500, times = 4) {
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

for (const [name, path] of Object.entries(files)) {
  if (!fs.existsSync(path)) {
    console.log("no file", path);
    continue;
  }
  const text = fs.readFileSync(path, "utf8");
  console.log("\n########", name, text.length);
  for (const term of [
    "CONNECTIVITY",
    "Connectivity",
    "Term. Type",
    "Term.Type",
    "Connection Group",
    "Loss Ratio",
    "deviceport",
    "DevicePort",
    "dtstrand",
    "splitterstrand",
    "getPorts",
    "getStrands",
    "materialType",
    "materialscontroller",
    "xType:\"devicetype\"",
    "\"devicetype\"",
    "porttype",
    "connType",
    "conntype",
    "power_draw_units"
  ]) around(text, term, 60, 420, 3);
}
