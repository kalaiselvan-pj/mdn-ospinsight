import fs from "fs";

const text = fs.readFileSync("data/web_webSettings.js", "utf8");
const main = fs.readFileSync("data/osp-main.js", "utf8");
const web = fs.readFileSync("data/web.js", "utf8");

function around(src, term, before = 200, after = 1800, times = 2) {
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

console.log("######## settings");
for (const term of [
  "ConnectivityEditor",
  "htmlTemplate:\"ospCommon/connectivityEditor\"",
  "Strands",
  "strandEditor",
  "StrandEditor",
  "termtype",
  "Add New Path",
  "inputPort",
  "inorout",
  "lossdb",
  "materialTypes",
  "PON Splitter",
  "devicetype",
  "refreshBtn",
  "getPorts",
  "ports.get",
  "strands.get",
  "connectivity.get",
  "connections.get",
  "xType:\"port\"",
  "xType:\"dp\"",
  "ToMaterialType",
  "toolbarItems",
  "openStrands",
  "openConnectivity"
]) around(text, term, 120, 900, 2);

console.log("\n######## main materialscontroller");
around(main, "materialscontroller", 80, 2500, 1);
around(main, "materialTypes:{", 40, 2500, 1);

console.log("\n######## web materialTypes");
around(web, "materialTypes:{", 40, 2000, 1);
around(web, "/materialscontroller", 40, 1500, 3);
around(web, "ConnectivityEditor", 80, 800, 2);
around(web, "getDevicePorts", 80, 800, 2);
around(web, "deviceports", 80, 800, 3);
