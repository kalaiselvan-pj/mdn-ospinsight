import fs from "fs";

const files = {
  settings: fs.readFileSync("data/web_webSettings.js", "utf8"),
  web: fs.readFileSync("data/web.js", "utf8"),
  main: fs.readFileSync("data/osp-main.js", "utf8")
};

function around(src, term, before = 80, after = 1200, times = 4) {
  let index = 0;
  let count = 0;
  while ((index = src.indexOf(term, index)) >= 0 && count < times) {
    console.log("\n====", term, count, "at", index, "====");
    console.log(src.slice(Math.max(0, index - before), index + after));
    index += term.length;
    count += 1;
  }
  if (!count) console.log("missing", term);
}

for (const [name, text] of Object.entries(files)) {
  console.log("\n########", name);
  for (const term of [
    "getAllByRelatedEntity",
    "portscontroller",
    "/ports",
    "links.get",
    "linkscontroller",
    "/links",
    "portcontroller",
    "relatedEntity",
    "shorthand:\"pt\"",
    "\"pt\"",
    "all.pt",
    "MaterialEditor",
    "openPorts",
    "PortsEditor",
    "strandList",
    "htmlTemplate:\"ospCommon/strand"
  ]) around(text, term, 60, 700, name === "web" ? 2 : 3);
}
