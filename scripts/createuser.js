const pgClient = require("../pg/pg");
let CryptoJS = require("crypto-js");

const createUser = async () => {
  let name = "testUser";
  let password = "test";
  let email = "test@team.com";

  let sql = `INSERT INTO public."Users" ("userName", "password", "userLevel", "email", "attempts") VALUES ( '${name}', '${CryptoJS.AES.encrypt(
    password,
    process.env.USER_KEY
  ).toString()}', 1, '${CryptoJS.AES.encrypt(
    email,
    process.env.USER_KEY
  ).toString()}', 0) RETURNING *`;

  await pgClient
    .query(sql)
    .then((sqlRes) => {
      console.log(sqlRes.rows);
    })
    .catch((err) => {
      console.log(err);
    });
};

createUser();
