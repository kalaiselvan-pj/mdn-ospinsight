import dotenv from "dotenv";
dotenv.config();

const base = `http://localhost:${process.env.PORT || 8080}`;
async function signIn(username, password) {
  const response = await fetch(`${base}/api/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password })
  });
  return response.json();
}
let auth = await signIn(process.env.ADMIN_USER, process.env.ADMIN_PASSWORD);
if (!auth.token) auth = await signIn(process.env.SEED_USER, process.env.SEED_PASSWORD);
if (!auth.token) throw new Error(auth.error || "login failed");
console.log("user", auth.user?.username || "ok");
const headers = { authorization: `Bearer ${auth.token}`, "content-type": "application/json" };

const get1 = await fetch(`${base}/api/ospi-styles`, { headers });
const rows = await get1.json();
console.log("get", get1.status, rows.length, rows.map((row) => `${row.xType}:${row.ospstyle.join(",")}`).join(" | "));

const original = JSON.parse(JSON.stringify(rows));
const bdg = rows.find((row) => row.xType === "bdg");
bdg.ospstyle = ["P", "#f4cccc", "#800080", "2", ""];
const put = await fetch(`${base}/api/ospi-styles`, {
  method: "PUT",
  headers,
  body: JSON.stringify({ rows })
});
const saved = await put.json();
console.log("put", put.status, saved.ok, saved.styles?.bdg);

const get2 = await fetch(`${base}/api/ospi-styles`, { headers });
const rows2 = await get2.json();
const bdg2 = rows2.find((row) => row.xType === "bdg");
console.log("reload", bdg2.ospstyle.join(","));

const restore = await fetch(`${base}/api/ospi-styles`, {
  method: "PUT",
  headers,
  body: JSON.stringify({ rows: original })
});
const restored = await restore.json();
console.log("restore", restore.status, restored.ok, restored.styles?.bdg);
