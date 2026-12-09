import fs from "fs";

const src = fs.readFileSync("data/osp-main.js", "utf8");
const start = src.indexOf('ap:l("ap","access_point","Access Point")');
if (start < 0) throw new Error("xType map not found");
const chunk = src.slice(start, start + 8000);
const re = /([A-Za-z0-9_]+):l\("([^"]+)","([^"]+)","([^"]+)"\)/g;
const items = [];
let match;
while ((match = re.exec(chunk))) {
  items.push({ key: match[1], xType: match[2], table: match[3], label: match[4] });
}
console.log("count", items.length);
for (const item of items) console.log(`${item.xType}\t${item.table}\t${item.label}`);
fs.writeFileSync("data/osp-xtype-catalog.json", JSON.stringify(items, null, 2));
