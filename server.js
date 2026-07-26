const port = 4150;

// const dotenv = require('dontenv');
const express = require("express");
const app = express();
const cors = require("cors");
var bodyParser = require("body-parser");

// dotenv.config();
app.use(cors());
app.use(bodyParser.json({ limit: "900mb", extended: true }));
app.use(
  bodyParser.urlencoded({
    limit: "900mb",
    extended: true,
    parameterLimit: 50000,
  })
);
app.use(bodyParser.text({ limit: "900mb" }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get("/", (req, res) => {
  res.send("Inventory System");
});

const login = require("./routes/login");
app.use("/login", login);
const users = require("./routes/users");
app.use("/users", users);
const assets = require("./routes/assets");
app.use("/assets", assets)

app.listen(port, () =>
  console.log(`\x1b[32m Backend is running on port: ${port} \x1b[0m`)
);
