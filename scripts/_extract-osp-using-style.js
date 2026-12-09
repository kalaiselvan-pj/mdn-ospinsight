import fs from "fs";

const files = fs.readdirSync("data").filter((name) => /\.(js|html)$/.test(name));
const terms = [
  "Using MI",
  "Using OSP",
  "using mi",
  "using osp",
  "Use MIStyle",
  "Use OSPStyle",
  "MI Style",
  "OSP Style",
  "mistyles",
  "ospstyles",
  "btnRender",
  "renderMode",
  "setRender",
  "toggleRender",
  "cmd:\"render\"",
  "cmd:\"mi\"",
  "cmd:\"osp\""
];

for (const file of files) {
  const src = fs.readFileSync(`data/${file}`, "utf8");
  for (const term of terms) {
    if (src.toLowerCase().includes(term.toLowerCase())) {
      const index = src.toLowerCase().indexOf(term.toLowerCase());
      console.log("HIT", file, term, index);
      console.log(src.slice(Math.max(0, index - 180), index + 500));
      console.log("---");
    }
  }
}
