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

//LOGIN USER
router.post("/", async (req, res) => {
  console.log("----- LOGIN -----");

  try {
    const { username, password } = req.body;
    //CHECK IF USER EMAIL HAS AN ACCOUNT
    let usersSql = `SELECT * from "Users"`;
    const usersRes = await pgClient.query(usersSql);
    const users = usersRes.rows;

    const userCheck = users.findIndex((e) => {
      return e.userName === username;
    });

    if (userCheck > -1) {
      // If the email has account next check passwords match
      if (
        decryptData(users[userCheck].password, process.env.USER_KEY) ===
          password &&
        !users[userCheck].blocked
      ) {
        if (!users[userCheck].firstLogin) {
          //Last login logged on DB
          let logSql = `UPDATE "Users" SET "lastLogin" = 'NOW()' WHERE "userId" = ${users[userCheck].userId}`;
          await pgClient
            .query(logSql)
            .then((res2) => {
              console.log("Last login date logged");
            })
            .catch((err) => {
              console.log(err);
              console.log("Unable to log last login date");
            });
        }

        //Re-set login attempts to zero
        let attemptResetSql = `UPDATE "Users" SET "attempts" = 0 WHERE "userId" = ${users[userCheck].userId}`;
        await pgClient
          .query(attemptResetSql)
          .then((res3) => {
            console.log("Login attempts reset to zero");
          })
          .catch((err) => {
            console.log(err);
            console.log("Unable to reset login attempts");
          });

        return res.status(200).json({
          username: users[userCheck].userName,
          userId: users[userCheck].userId,
          access: users[userCheck].userLevel,
          firstLogin: users[userCheck].firtLogin,
        });
      } else {
        if (users[userCheck].attempts < 3) {
          let _attempts = users[userCheck].attempts + 1;

          let attemptSql = `UPDATE "Users" SET "attempts" = ${_attempts} WHERE "userId" = ${users[userCheck].userId}`;
          await pgClient
            .query(attemptSql)
            .then((res2) => {
              return res.status(400).json({
                message: "Invalid Password",
              });
            })
            .catch((err) => {
              console.log(err);
            });
        } else {
          let blockSql = `UPDATE "Users" SET "blocked" = ${true} WHERE "userId" = ${
            users[userCheck].userId
          }`;
          await pgClient
            .query(blockSql)
            .then((res3) => {
              return res.status(400).json({
                message: "Account blocked - Contact the development team",
              });
            })
            .catch((err) => {
              console.log(err);
            });
        }
      }
    } else {
      return res.status(401).json({
        message: "An account with this username does not exist",
      });
    }
  } catch (err) {
    console.log(`Login failed with error: ${err.message}`);
  }
});

//CREATE NEW PASSWORD
router.post("/create-password", async (req, res) => {
  console.log("----- CREATE NEW PASSWORD -----");
  try {
    let { oldPassword, newPassword, userId } = req.body;
    let sql = `SELECT * FROM "Users" WHERE "userId" = ${userId}`;

    await pgClient
      .query(sql)
      .then(async (res2) => {
        let _user = res2.rows[0];
        //Compare that the oldpassword match DB password
        let decryptedOldPassword = decryptData(
          _user.password,
          process.env.USER_KEY
        );
        if (decryptedOldPassword === oldPassword) {
          //Update old password to new
          let passwordSql = `UPDATE "Users" SET "password" = '${CryptoJS.AES.encrypt(
            newPassword,
            process.env.USER_KEY
          ).toString()}', "firtLogin" = ${false} WHERE "userId" = ${userId}`;

          await pgClient
            .query(passwordSql)
            .then((res3) => {
              console.log("Password has been changed");
            })
            .catch((err) => {
              console.log("Unable to change password:", err);
            });

          res.status(200).json({ authorised: true });
        } else {
          res.status(400).json({ authorised: false });
        }
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to find user" });
      });
  } catch (err) {
    console.log(err);
  }
});

//PASSWORD RESET
router.post("/reset-password", async (req, res) => {
  console.log("----- PASSWORD RESET ------");
  try {
    let { email } = req.body;

    //CHECK IF USER EMAIL ALREADY EXISTS
    let userEmailSQL = `SELECT "userId","email" from "Users"`;
    const emailsRes = await pgClient.query(userEmailSQL);
    const emails = emailsRes.rows;

    const emailCheck = emails.findIndex((e) => {
      const decryptedEmail = decryptData(e.email, process.env.USER_KEY);
      return decryptedEmail === email;
    });

    if (emailCheck === -1) {
      // If the email does not exist, send response and stop further processing
      return res.status(409).json({
        message: "User account does not exist",
      });
    }

    //UPDATE PASSWORD AND EMAIL NEW PASSWORD TO USER
    let newPassword = Math.random().toString(20).substring(2, 10);

    let updatePasswordSQL = `UPDATE "Users" SET "password" = '${CryptoJS.AES.encrypt(
      newPassword,
      process.env.USER_KEY
    ).toString()}', "attempts" = 0, "blocked" = false, "firtLogin" = true WHERE "userId" = ${
      emails[emailCheck].userId
    }`;

    await pgClient
      .query(updatePasswordSQL)
      .then((res2) => {
        //EMAIL USER
        let message = {
          from: "Inventory System <>",
          to: email,
          subject: `Your Inventory System password has been reset`,
          html: "",
        };

        message.html = `<html>
        <body>
          <p>Hello,</p>
          <p>Your password for the Inventory system has been reset. Please log in with your new one time password below. Please keep this password safe.</p>
          <br/>
          <p>Once you log in for the first time you will be re-directed to change your password. Please be mindful of the data held in this system, for that reason if you block yourself (3 attempts) out of your account, you will need to contact us to reset it.</p>
          <br/>
          <p>If you think your password is at risk, please contact us to send you a link to reset it.</p>
          <br/>
          <p>One time password: <strong>${newPassword}</strong></p>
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

        return res.status(200).json({
          message: "New password changed",
        });
      })
      .catch((err) => {
        console.log(err);
        return res.status(409).json({
          message: "Could not update new password",
        });
      });
  } catch (err) {
    console.log(`Password reset failed with error: ${err.message} `);
  }
});

module.exports = router;
