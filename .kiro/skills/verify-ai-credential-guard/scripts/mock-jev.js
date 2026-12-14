const http = require("http");
const fs = require("fs");
const logFile = process.argv[2];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    fs.appendFileSync(logFile, JSON.stringify({ auth: req.headers.authorization || null, state: JSON.parse(body || "{}").state }) + "\n");
    const scoreFile = logFile + ".score";
    const score = fs.existsSync(scoreFile) ? parseFloat(fs.readFileSync(scoreFile, "utf8")) : 0.01;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ answers: { "jev-credential": { type: "noul", noul: score }, "jev-unauthorized-access": { type: "noul", noul: score } } }));
  });
});
server.listen(0, "127.0.0.1", () => console.log(server.address().port));
