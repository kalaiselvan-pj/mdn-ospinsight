import fs from "fs";

const web = fs.readFileSync("data/web.js", "utf8");
const idx = web.indexOf("showNetworkControls");
console.log(web.slice(idx, idx + 3500));

const idx2 = web.indexOf("$defaultTypes");
console.log("\n\n$defaultTypes", idx2);
if (idx2 >= 0) console.log(web.slice(idx2 - 400, idx2 + 800));

const idx3 = web.indexOf("data-cmd=");
console.log("\n\nfirst data-cmd", idx3);
if (idx3 >= 0) console.log(web.slice(idx3 - 80, idx3 + 200));

let i = 0;
let n = 0;
while ((i = web.indexOf("data-cmd=", i)) >= 0 && n < 40) {
  const slice = web.slice(i, i + 80);
  if (slice.includes("Type") || slice.includes("Setting") || slice.includes("Theme") || slice.includes("Alarm") || slice.includes("Note") || slice.includes("Attribute") || slice.includes("Map") || slice.includes("material")) {
    console.log(n, slice);
  }
  i += 9;
  n += 1;
}

const idx4 = web.indexOf("toggleNetworkItem");
console.log("\n\ntoggleNetworkItem", web.slice(idx4, idx4 + 1500));
