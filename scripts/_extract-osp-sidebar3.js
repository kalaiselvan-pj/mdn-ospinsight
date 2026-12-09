import fs from "fs";

const web = fs.readFileSync("data/web.js", "utf8");

const idx = web.indexOf("handleEvents:function(e,t){a.a.track(\"Network Map Sidebar");
console.log("handleEvents idx", idx);

const je = web.indexOf("je=");
console.log("je=", je);

// sidebar event map
let i = web.indexOf("Network Map Sidebar");
console.log(web.slice(i - 200, i + 200));

const cmds = ["defaultTypes", "defaultAttributes", "fieldNotes", "alarmViewer", "objectThemes", "types", "materials", "spanNetwork"];
for (const cmd of cmds) {
  let p = 0;
  let n = 0;
  while ((p = web.indexOf(cmd, p)) >= 0 && n < 3) {
    const slice = web.slice(Math.max(0, p - 50), p + 180);
    if (slice.includes("cmd") || slice.includes("name=") || slice.includes("je[") || slice.includes("function")) {
      console.log("\n--", cmd, p);
      console.log(slice);
      n += 1;
    }
    p += cmd.length;
  }
}

const main = fs.readFileSync("data/osp-main.js", "utf8");
const l = main.indexOf('apt:l("apt","access_pointtype","Access Point Type")');
console.log("\n\ntype map", main.slice(l - 80, l + 1200));
