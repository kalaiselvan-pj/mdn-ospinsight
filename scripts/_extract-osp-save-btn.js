import fs from "fs";

const src = fs.readFileSync("data/osp-main.js", "utf8");
for (const term of ["addBtn", "faClass:\"fa-plus", "key:\"addBtn\"", "function p(", "fal fa-"]) {
  const index = src.indexOf(term);
  console.log("\n====", term, index, "====");
  if (index >= 0) console.log(src.slice(index, index + 700));
}
