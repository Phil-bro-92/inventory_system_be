const express = require("express");
const dotenv = require("dotenv");
dotenv.config();

const router = express.Router();
let CryptoJS = require("crypto-js");
const nodemailer = require("nodemailer");
const { decryptData } = require("../utils/cryptoUtils");

const pgClient = require("../pg/pg");

const transporter = nodemailer.createTransport({
  host: process.env.EMAIL_HOST,
  port: process.env.EMAIL_PORT,
  secure: true,
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

//GET ALL USERS
router.get("/all-users", async (req, res) => {
  console.log("----- ALL USERS -----");
  try {
    let sql = `SELECT "userId", "userName", email,  "userLevel", "levelType", "blocked" FROM "Users" LEFT JOIN "UserLevel" ON "Users"."userLevel" = "UserLevel"."levelId" WHERE "archived" IS NULL ;`;
    let users = [];
    await pgClient
      .query(sql)
      .then((res) => {
        users = res.rows;
      })
      .catch((err) => {
        console.log(err);
      });

    return res.status(200).json({ users: users });
  } catch (err) {
    console.log(err);
  }
});

//CREATE A USER
router.post("/create-user", async (req, res) => {
  console.log("----- CREATE USER -----");
  try {
    const { username, email, userLevel, currentUser } = req.body;
    const password = Math.random().toString(20).substring(2, 10);
    const user = {
      userName: username,
      password: password,
      userAccessLevel: userLevel,
      email: email,
    };

    //CHECK IF USER EMAIL OR USERNAME ALREADY EXISTS
    let userEmailSQL = `SELECT "email", "userName" from "Users"`;
    const emailsRes = await pgClient.query(userEmailSQL);
    const emails = emailsRes.rows;

    const usernameCheck = emails.findIndex((e) => {
      return e.userName === username;
    });

    if (usernameCheck > -1) {
      // If the username already exists, send response and stop further processing
      return res.status(409).json({
        message: "User account with the provided username already exists",
      });
    }

    const emailCheck = emails.findIndex((e) => {
      const decryptedEmail = decryptData(e.email, process.env.USER_KEY);
      return decryptedEmail === email;
    });

    if (emailCheck > -1) {
      // If the email already exists, send response and stop further processing
      return res.status(409).json({
        message: "User account with the provided email already exists",
      });
    }

    //SEND EMAIL TO USER WITH PASSWORD
    let sql = `INSERT INTO "Users" ("userName", "password", "userLevel", "email", "attempts", "blocked", "firtLogin") 
    VALUES ( '${user.userName}', '${CryptoJS.AES.encrypt(
      user.password,
      process.env.USER_KEY
    ).toString()}', ${user.userAccessLevel}, '${CryptoJS.AES.encrypt(
      user.email,
      process.env.USER_KEY
    ).toString()}', 0, false, true) RETURNING *`;

    await pgClient.query(sql).then(async (res2) => {
      let message = {
        from: "Inventory System <>",
        to: user.email,
        subject: `Your User for the Inventory System has been created`,
        html: "",
      };

      message.html = `<html>
      <body>
      <p>Hello,</p>
      <p>Your new user for the Inventory System has been created.</p>
      <br/>
      <br/>
      <p>Once you log in for the first time you will be re-directed to change your password. Please be mindful of the data held in this system, for that reason if you block yourself (3 attempts) out of your account, you will need to contact us to reset it.</p>
      <br/>
      <p>If you think your password is at risk, please contact us to send you a link to reset it.</p>
      <br/>
      <p>Username: <strong>${user.userName}</strong></p>
      <br/>
      <p>One time password: <strong>${user.password}</strong></p>
      <br/>
      <p>Kind regards</p>
      <p>Inventory System</p>
      </body>
    </html>`;

      transporter.sendMail(message, function (error, info) {
        if (error) {
          console.log(`\x1b[41m ${error} \x1b[0m`);
        } else {
          console.log(`\x1b[32m ----- EMAIL SENT ----- \x1b[0m`);
        }
      });

      //ADD A LOG
      let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log") VALUES (${parseInt(
        currentUser
      )}, 'NOW()', 'User with ID:${currentUser} has created a user with username:${
        user.userName
      }')`;

      await pgClient
        .query(sqlLog)
        .then((res3) => {
          console.log("Log inserted successfully");
        })
        .catch((err) => {
          console.log(`Error adding log: ${err}`);
        });
    });

    res.status(201).json({ message: "User successfully added" });
  } catch (err) {
    console.log(err);
    res.status(400).json({ message: "unable to add user" });
  }
});

//UPDATE A USER
router.post("/update-user", async (req, res) => {
  console.log("----- UPDATE USER ------");
  try {
    let { currentUser, currentUsername, userId, username, email, userLevel } =
      req.body;
    //UPDATE USER IN DB
    let updateSQL = `UPDATE "Users" SET "userName" = '${username}', "email" = '${CryptoJS.AES.encrypt(
      email,
      process.env.USER_KEY
    ).toString()}', "userLevel" = ${parseInt(
      userLevel
    )} WHERE "userId" = ${parseInt(userId)}`;

    await pgClient
      .query(updateSQL)
      .then(async (res2) => {
        //ADD A LOG
        let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log") VALUES (${parseInt(
          currentUser
        )}, 'NOW()', 'User with ID: ${currentUser} and username: ${currentUsername} has updated a user with user ID:${userId} and username: ${username}')`;

        await pgClient
          .query(sqlLog)
          .then((res3) => {
            console.log("Log inserted successfully");
          })
          .catch((err) => {
            console.log(`Error adding log: ${err}`);
          });
        res.status(201).json({ message: "User updated" });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to update user" });
      });
  } catch (err) {
    console.log(err);
  }
});

//DELETE (ARCHIVE) A USER
router.post("/delete-user", async (req, res) => {
  console.log("----- DELETE (ARCHIVE) USER -----");
  try {
    let { userId, currentUser, currentUsername } = req.body;
    let archiveSql = `UPDATE "Users" SET "archived" = true WHERE "userId" = ${userId}`;

    await pgClient
      .query(archiveSql)
      .then(async (res2) => {
        //ADD A LOG
        let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log") VALUES (${parseInt(
          currentUser
        )}, 'NOW()', 'User with ID: ${currentUser} and username: ${currentUsername} has deleted (archived) the user with user ID:${userId}')`;

        await pgClient
          .query(sqlLog)
          .then((res3) => {
            console.log("Log inserted successfully");
          })
          .catch((err) => {
            console.log(`Error adding log: ${err}`);
          });
        res.send(200).json({ message: "User successfully deleted" });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to delete user" });
      });
  } catch (err) {
    console.log(err);
  }
});

//UNBLOCK A USER
router.post("/unblock", async (req, res) => {
  console.log("----- UNBLOCK USER -----");
  try {
    let { currentUser, userId, currentUsername, username, email } = req.body;
    const password = Math.random().toString(20).substring(2, 10);
    let sql = `UPDATE "Users" SET "password" = '${CryptoJS.AES.encrypt(
      password,
      process.env.USER_KEY
    ).toString()}',"attempts" = 0, "blocked" = false, "firstLogin" = true WHERE "userId" = ${userId}`;
    await pgClient
      .query(sql)
      .then(async (res2) => {
        //SEND USER THEIR NEW PASSWORD
        let message = {
          from: "Inventory System <>",
          to: email,
          subject: `Your Account has been unlocked for the Inventory System`,
          html: "",
        };

        message.html = `<html>
        <body>
        <p>Hello,</p>
        <p>Your Inventory System account had been unlocked.</p>
        <br/>
        <br/>
        <p>Once you log in for the first time you will be re-directed to change your password. Please be mindful of the data held in this system, for that reason if you block yourself (3 attempts) out of your account, you will need to contact us to reset it.</p>
        <br/>
        <p>If you think your password is at risk, please contact the us to send you a link to reset it.</p>
        <br/>
        <p>Username: <strong>${username}</strong></p>
        <br/>
        <p>One time password: <strong>${password}</strong></p>
        <br/>
        <p>Kind regards</p>
        <p>Inventory System</p>
        </body>
        </html>`;

        transporter.sendMail(message, function (error, info) {
          if (error) {
            console.log(`\x1b[41m ${error} \x1b[0m`);
          } else {
            console.log(`\x1b[32m ----- EMAIL SENT ----- \x1b[0m`);
          }
        });
        //ADD A LOG
        let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log") VALUES (${parseInt(
          currentUser
        )}, 'NOW()', 'User with ID:${currentUser} and username: ${currentUsername} has unblocked user with user ID:${userId} and username: ${username}')`;

        await pgClient
          .query(sqlLog)
          .then((res3) => {
            console.log("Log inserted successfully");
          })
          .catch((err) => {
            console.log(`Error adding log: ${err}`);
          });
        res.status(200).json({ message: "User unblocked" });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to unblock user" });
      });
  } catch (err) {
    console.log(err);
  }
});

router.post("/block-user", async (req, res) => {
  console.log("----- BLOCK USER -----");
  try {
    let { userId, currentUser, currentUsername, username } = req.body;
    let sql = `UPDATE users SET blocked = true WHERE userId = ${userId}`;

    await pgClient
      .query(sql)
      .then(async (resp) => {
        let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log") VALUES (${parseInt(
          currentUser
        )}, 'NOW()', 'User with ID:${currentUser} and username: ${currentUsername} has blocked user with user ID:${userId} and username: ${username}')`;

        await pgClient
          .query(sqlLog)
          .then((res3) => {
            console.log("Log inserted successfully");
          })
          .catch((err) => {
            console.log(`Error adding log: ${err}`);
          });
        res.status(200).json({ message: "User blocked" });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to block user" });
      });
  } catch (err) {
    console.log(err);
    res.status(400).json({ message: "Unable to block user" });
  }
});

//GET USER ACCESS LEVELS
router.get("/access-levels", async (req, res) => {
  console.log("----- USER ACCESS LEVELS ------");
  try {
    let sql = 'SELECT * FROM "UserLevel"';
    let accessLevels = [];
    await pgClient
      .query(sql)
      .then((res) => {
        accessLevels = res.rows;
      })
      .catch((err) => {
        console.log(err);
      });

    return res.status(200).json({ accessLevels });
  } catch (err) {
    console.log(err);
  }
});

//GET USER LOGS
router.post(`/user-logs`, async (req, res) => {
  console.log("------ USER LOGS ------");
  try {
    let { userId } = req.body;
    let sql = `SELECT * FROM "Logs" WHERE "userId" = ${userId} ORDER BY "date" DESC`;

    await pgClient
      .query(sql)
      .then((res2) => {
        res.status(200).json({ logs: res2.rows });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to get logs" });
      });
  } catch (err) {
    console.log(err);
  }
});

module.exports = router;
