import fs from "fs";

const web = fs.readFileSync("data/web.js", "utf8");
const idx = web.indexOf("objectThemes:Ae((async function(e,t){await _.a.loadThemeControl");
console.log("around objectThemes handler");
console.log(web.slice(idx - 2500, idx + 2000));
