import fs from "fs";
const dicts = JSON.parse(fs.readFileSync("data/osp-isp-dicts.json", "utf8"));
for (const [key, fields] of Object.entries(dicts)) {
  if (!Array.isArray(fields) || !fields.length) {
    console.log(key, "empty");
    continue;
  }
  console.log("\n====", key, fields.length, "====");
  for (const field of fields) {
    console.log([
      field.fieldorder,
      field.fieldname,
      field.caption,
      field.required ? "REQ" : "opt",
      field.visible === false ? "hidden" : "vis",
      field.defaultvalue ?? "",
      field.customdropdown ? "dropdown" : ""
    ].join(" | "));
  }
}
