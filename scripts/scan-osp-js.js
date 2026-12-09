import fs from "fs";
const files = ["data/web.js", "data/vendors_web.js", "data/osp-main.js", "data/web_webSettings.js"];
const keys = [
  "Create Room", "Create Floor", "Create Rack", "Create Equipment",
  "Add Room", "Add Floor", "Add Rack", "Add Equipment",
  "createRoom", "createFloor", "createRack", "createEquipment",
  "ISP View", "ispView", "Inside Plant", "xType:\"room\"", "\"room\"",
  "getOSPDictionary", "locationxobject", "RM-"
];
for (const file of files) {
  if (!fs.existsSync(file)) continue;
  const text = fs.readFileSync(file, "utf8");
  console.log("===", file, text.length);
  for (const key of keys) {
    const n = text.split(key).length - 1;
    if (n) console.log(" ", key, n);
  }
}
const text = fs.readFileSync("data/web.js", "utf8");
let index = 0;
let count = 0;
while ((index = text.indexOf("Room", index)) >= 0 && count < 12) {
  console.log("Room ctx", text.slice(Math.max(0, index - 40), index + 50).replace(/\s+/g, " "));
  index += 4;
  count += 1;
}
