import fs from "fs";

const files = {
  web: fs.readFileSync("data/web.js", "utf8"),
  main: fs.readFileSync("data/osp-main.js", "utf8")
};

function around(text, term, before = 60, after = 1600, times = 2) {
  let index = 0;
  let count = 0;
  while ((index = text.indexOf(term, index)) >= 0 && count < times) {
    console.log("\n====", term, count, "at", index, "====");
    console.log(text.slice(Math.max(0, index - before), index + after));
    index += term.length;
    count += 1;
  }
  if (!count) console.log("missing", term);
}

for (const [name, text] of Object.entries(files)) {
  console.log("\n########", name);
  around(text, "GetFieldsByXType", 40, 800, 2);
  around(text, "xType:\"apt\"", 80, 1200, 2);
  around(text, "\"apt\":", 40, 400, 3);
  around(text, "materialTypeEditor", 40, 800, 2);
  around(text, "Type Editor", 40, 800, 2);
  around(text, "selectDefaults", 40, 200, 3);
}

around(files.main, "typ:{property", 40, 400, 3);
around(files.main, "s.a.typ", 40, 300, 5);
around(files.main, "property:\"typ\"", 80, 500, 8);
around(files.main, "property:\"typesize\"", 80, 400, 5);
around(files.main, "property:\"strands\"", 80, 400, 3);
around(files.main, "property:\"capacity\"", 80, 400, 4);
around(files.main, "property:\"floors\"", 80, 400, 3);
around(files.main, "property:\"splitter\"", 80, 400, 3);
around(files.main, "property:\"dielectric\"", 80, 400, 2);
around(files.main, "property:\"numberports\"", 80, 400, 2);
around(files.main, "property:\"paneltemplateid\"", 80, 400, 2);
around(files.main, "property:\"pole_linetypeid\"", 80, 800, 2);
around(files.web, "GetDictionary", 40, 600, 2);
around(files.main, "getOSPDictionary", 40, 800, 2);
around(files.main, "/dictionary", 40, 600, 3);
