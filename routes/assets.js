const express = require("express");
const dotenv = require("dotenv");
dotenv.config();
const multer = require("multer");
const { google } = require("googleapis");
const nodemailer = require("nodemailer");
const router = express.Router();
const pgClient = require("../pg/pg");
const apiKeys = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT);
const stream = require("stream"); // Added

const transporter = nodemailer.createTransport({
  host: process.env.EMAIL_HOST,
  port: process.env.EMAIL_PORT,
  secure: true,
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

// ===== GOOGLE DRIVE UPLOAD SECTION  =====

// Set up multer to handle file uploads
multer({ storage: multer.memoryStorage() });
// Define the scope for Google Drive API
const SCOPES = ["https://www.googleapis.com/auth/drive"];

// Function to authorize and get access to Google Drive API
async function authorize() {
  const auth = new google.auth.JWT(
    apiKeys.client_email,
    null,
    apiKeys.private_key,
    SCOPES
  );

  try {
    await auth.authorize();
    return auth;
  } catch (error) {
    throw new Error(`Error authorizing Google Drive API: ${error.message}`);
  }
}
// Function to upload a file to Google Drive
async function uploadFile(auth, fileBuffer, fileName, folderId, fileType) {
  const drive = await google.drive({ version: "v3", auth });

  const fileMetadata = {
    name: fileName, // Extract file name from path
    parents: [folderId], // Folder ID to upload the file into
  };

  const media = {
    mimeType: fileType, // Guess the MIME type based on the file extension
    body: new stream.PassThrough().end(fileBuffer),
  };

  try {
    const response = await drive.files.create({
      resource: fileMetadata,
      media: media,
      fields: "id", // Specify the fields to return
    });

    // console.log("File uploaded successfully. File ID:", response.data.id);
    return response.data;
  } catch (error) {
    throw new Error(`Error uploading file to Google Drive: ${error.message}`);
  }
}

//========== ROUTES ===========

//GET ALL ASSESTS
router.get("/all-assets", async (req, res) => {
  console.log("----- ALL ASSETS ------");
  try {
    let sql = `SELECT 
    "userName", 
    "assetId", 
    "assetName",
    "assetImage",
    "Assets"."assetType" as "assetTypeId", 
    "Assets"."locationId", 
    "locationName", 
    "AssetType"."assetType" as "assetTypeName", 
    CAST("Assets"."owner" AS INTEGER) as "owner",
    "checkedIn", 
    "update",
    "Assets"."disabled",
    "Assets"."serialNumber",
    notes,
    "Company"."name" as "company",
    "Company"."id" as "companyId"
    FROM "Assets" 
    LEFT JOIN "Location" ON "Assets"."locationId" = "Location"."locationId" 
    LEFT JOIN "AssetType" ON "Assets"."assetType" = "AssetType"."assetTypeId"
    LEFT JOIN "Company" ON "Assets"."companyId" = "Company"."id"
    LEFT JOIN "Users" ON CAST("Assets"."owner" AS INTEGER) = "Users"."userId" WHERE "Assets"."archived" IS NULL
    ORDER BY "assetId" ASC;`;
    let assets = [];

    await pgClient
      .query(sql)
      .then(async (res2) => {
        let _assets = res2.rows;
        //ADD DAMAGES ARRAY TO ASSETS
        for (let a = 0; a < _assets.length; a++) {
          let base64Image = _assets[a].assetImage;
          let fileType = "";

          if (base64Image) {
            base64Image = base64Image.toString("base64");
            const match = base64Image.match(/^data:image\/([a-zA-Z]*);base64,/);
            if (match) {
              fileType = match[1];
            }
          }

          let damageSQl = `SELECT "userName", "damageId", "assetId", "Damages"."userId", note, date
          FROM public."Damages"
          LEFT JOIN "Users"
          ON "Damages"."userId" = "Users"."userId" WHERE "assetId" = '${_assets[a].assetId}'`;
          await pgClient
            .query(damageSQl)
            .then((res3) => {
              let _asset = {
                ..._assets[a],
                damages: res3.rows,
                assetImage: base64Image ? base64Image : null,
              };
              assets.push(_asset);
            })
            .catch((err) => {
              console.log(err);
            });
        }
      })
      .catch((err) => {
        console.log(err);
      });

    return res.status(200).json({ assets: assets });
  } catch (err) {
    console.log(err);
  }
});

//GET ASSET BY ID
router.post(`/fetch-asset`, async (req, res) => {
  console.log("----- GET ASSET BY ID -----");
  try {
    let { assetId } = req.body;
    let sql = `SELECT * FROM "Assets" WHERE "assetId" = '${assetId}'`;

    await pgClient
      .query(sql)
      .then((res2) => {
        res.status(200).json({ asset: res2.rows[0] });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to fetch asset" });
      });
  } catch (err) {
    console.log(err);
  }
});

//CREATE ASSET
router.post(`/add-asset`, async (req, res) => {
  console.log("----- ADD ASSSET ------");
  try {
    let {
      assetName,
      assetType,
      currentUser,
      currentUsername,
      assetSerial,
      assetId,
      assetImage,
      fileType,
      company,
    } = req.body;

    //CHECK IF ID ALREADY EXISTS AND EXIT IF IT DOES
    let idCheckSql = `SELECT * FROM "Assets" WHERE "assetId" = '${assetId}'`;
    let idCheck = await pgClient.query(idCheckSql);

    if (idCheck.rows.length > 0) {
      return res
        .status(400)
        .json({ message: "Asset with this ID already exists" });
    } else {
      // Decode the base64 image to buffer
      const imageBuffer = Buffer.from(assetImage, "base64"); // Convert base64 string to buffer

      // Authorize Google API
      const authClient = await authorize();

      // Upload file to Google Drive
      const uploadedFile = await uploadFile(
        authClient,
        imageBuffer, // Send the image buffer
        assetName + "." + fileType.split("/")[1], // File name (with extension)
        process.env.GOOGLE_DRIVE_FOLDER_ID, // Google Drive folder ID
        fileType
      );

      const fileId = uploadedFile.id;

      //CAPITALISE ASSET NAME
      let assetCapitalised = assetName
        .split(" ")
        .map((word) => {
          return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
        })
        .join(" ");

      let sql = `INSERT INTO "Assets" ("assetId", "assetName", "assetType", "locationId", "checkedIn", "disabled", "serialNumber", "assetImage", "companyId" ) VALUES ('${assetId}','${assetCapitalised}', ${assetType}, 4, true, false, '${assetSerial}', 'https://drive.google.com/uc?export=view&id=${fileId}', ${company})`;

      await pgClient
        .query(sql)
        .then(async (res2) => {
          //ADD A LOG
          let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log") VALUES (${parseInt(
            currentUser
          )}, 'NOW()', 'User with ID:${currentUser} and username: ${currentUsername} has created a asset with assetName:${assetName}')`;

          await pgClient
            .query(sqlLog)
            .then((res3) => {
              console.log("Log inserted successfully");
            })
            .catch((err) => {
              console.log(`Error adding log: ${err}`);
            });
        })
        .catch((err) => {
          console.log(err);
        });
    }
    res.status(201).json({ message: "Asset successfully added" });
  } catch (err) {
    console.log(err);
  }
});

//UPDATE ASSET
router.post(`/update-asset`, async (req, res) => {
  console.log("----- UPDATE ASSET -----");
  try {
    let {
      currentUser,
      assetName,
      assetType,
      assetId,
      locationId,
      currentUsername,
      assetSerial,
      company,
    } = req.body;

    //CAPITALISE ASSET NAME
    let assetCapitalised = assetName
      .split(" ")
      .map((word) => {
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      })
      .join(" ");

    let safeAssetName = assetCapitalised.replace(/'/g, "''"); // Escapes single quotes
    let sql = `UPDATE "Assets" SET "assetName" = '${safeAssetName}', "assetType" = ${assetType}, "locationId" = ${locationId}, "serialNumber" = '${assetSerial}', "companyId" = ${company} WHERE "assetId" = '${assetId}'`;

    await pgClient
      .query(sql)
      .then(async (res2) => {
        //ADD A LOG
        let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log", "assetId") VALUES (${parseInt(
          currentUser
        )}, 'NOW()', 'User with ID:${currentUser} and username: ${currentUsername} has updated asset with ID: ${assetId} and name: ${assetName} to  location: ${locationId}', '${assetId}')`;

        await pgClient
          .query(sqlLog)
          .then((res3) => {
            console.log("Log inserted successfully");
          })
          .catch((err) => {
            console.log(`Error adding log: ${err}`);
          });
        res.status(201).json({ message: "Asset updated" });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to update asset" });
      });
  } catch (err) {
    console.log(err);
  }
});

//UPDATE ASSET IMAGE
router.post(`/update-asset-image`, async (req, res) => {
  console.log("----- UPDATE ASSET IMAGE -----");
  try {
    let {
      assetId,
      assetImage,
      fileType,
      currentUser,
      currentUsername,
      assetName,
    } = req.body;

    // Decode the base64 image to buffer
    const imageBuffer = Buffer.from(assetImage, "base64"); // Convert base64 string to buffer
    // Authorize Google API
    const authClient = await authorize();

    // Upload file to Google Drive
    const uploadedFile = await uploadFile(
      authClient,
      imageBuffer, // Send the image buffer
      assetName + "." + fileType.split("/")[1], // File name (with extension)
      process.env.GOOGLE_DRIVE_FOLDER_ID, // Google Drive folder ID
      fileType
    );

    const fileId = uploadedFile.id;

    let sql = `UPDATE "Assets" SET "assetImage" = 'https://drive.google.com/uc?export=view&id=${fileId}' WHERE "assetId" = '${assetId}'`;

    await pgClient.query(sql).then(async (res2) => {
      //ADD A LOG
      let sqlLog = `INSERT INTO "Logs"  ("userId", "date", "log") VALUES (${parseInt(
        currentUser
      )}, 'NOW()', 'User with ID:${currentUser} and username ${currentUsername} has updated the asset image with assetID:${assetId}')`;

      await pgClient
        .query(sqlLog)
        .then((res3) => {
          console.log("Log inserted successfully");
        })
        .catch((err) => {
          console.log(`Error adding log ${err}`);
        });
      res.status(201).json({ message: "Asset Image updated" });
    });
  } catch (err) {
    console.log(err);
    res.status(400).json({ message: "Unable to update asset image" });
  }
});

//DELETE (ARCHIVE) ASSET
router.post("/delete-asset", async (req, res) => {
  console.log("------ DELETE (ARCHIVE) ASSET ------");
  try {
    let { assetId, currentUser, currentUsername } = req.body;
    let archiveSql = `Update "Assets" SET "archived" = true WHERE "assetId" = '${assetId}'`;

    await pgClient
      .query(archiveSql)
      .then(async (res2) => {
        //ADD A LOG
        let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log") VALUES (${parseInt(
          currentUser
        )}, 'NOW()', 'User with ID: ${currentUser} and username: ${currentUsername} has deleted (archived) the asset with asset ID:${assetId}')`;

        await pgClient
          .query(sqlLog)
          .then((res3) => {
            console.log("Log inserted successfully");
          })
          .catch((err) => {
            console.log(`Error adding log: ${err}`);
          });
        res.send(200).json({ message: "Asset successfully deleted" });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to delete asset" });
      });
  } catch (err) {
    console.log(err);
  }
});

//ASSET DAMAGE LOG
router.post("/asset-damage", async (req, res) => {
  console.log("----- ASSET DAMAGE LOG -----");
  try {
    let { currentUser, damageMessage, assetId, username, assetName } = req.body;

    let sql = `INSERT INTO "Damages" ("assetId", "userId", "note", "date") VALUES ('${assetId}', ${currentUser}, '${damageMessage}','NOW()')`;
    await pgClient
      .query(sql)
      .then(async (res2) => {
        //ADD A LOG
        let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log", "assetId") VALUES (${parseInt(
          currentUser
        )}, 'NOW()', 'User with ID:${currentUser} and username: ${username} has logged a damage for asset with ID: ${assetId} and name: ${assetName}', '${assetId}')`;

        await pgClient
          .query(sqlLog)
          .then((res3) => {
            console.log("Log inserted successfully");
          })
          .catch((err) => {
            console.log(`Error adding log: ${err}`);
          });
        //SEND EMAIL ADVISING OF DAMAGE
        let message = {
          from: "Inventory System <>",
          to: "",
          subject: `A Damage has been logged on the Inventory System`,
          html: "",
        };

        message.html = `<html>
        <body>
          <p>Hello,</p>
          <p>Username: <b>${username}</b> has logged a damage on the Inventory system.</p>
          <br/>
          <p>The asset that has been damaged is called: <b>${assetName}</b>, and has an ID: <b>${assetId}</b></p>
          <br/>
          <p>${username} has left the following description of the damage:</p>
          <br/>
          <p><b>${damageMessage}</b></p>
          <br/>
          <p>Kind regards</p>
          <p>Inventory System</p>
        </html>`;

        transporter.sendMail(message, function (error, info) {
          if (error) {
            console.log(`\x1b[41m ${error} \x1b[0m`);
          } else {
            console.log(`\x1b[32m ----- EMAIL SENT ----- \x1b[0m`);
          }
        });

        res.status(201).json({ message: "Damage has been logged" });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to log damage" });
      });
  } catch (err) {
    console.log(err);
  }
});

//ASSET DISABLED
router.post("/disable-toggle", async (req, res) => {
  console.log("----- DISABLE ASSET TOGGLE ----- ");
  try {
    let { disable, assetId, currentUser, currentUsername } = req.body;

    let sql = `UPDATE "Assets" SET "disabled" = ${disable} WHERE "assetId" = '${assetId}'`;

    await pgClient
      .query(sql)
      .then(async (res2) => {
        //ADD A LOG
        let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log", "assetId") VALUES (${parseInt(
          currentUser
        )}, 'NOW()', 'User with ID:${currentUser} and username: ${currentUsername} has set disabled to ${disable} for asset with ID:${assetId}', '${assetId}')`;
        await pgClient
          .query(sqlLog)
          .then((res3) => {
            console.log("Log inserted successfully");
          })
          .catch((err) => {
            console.log(`Error adding log: ${err}`);
          });

        res
          .status(200)
          .json({ message: `Asset disabled marked to ${disable}` });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to toggle asset disabled" });
      });
  } catch (err) {
    console.log(err);
  }
});

//CHECK OUT ASSET
router.post("/check-out", async (req, res) => {
  console.log("----- CHECKOUT ASSET -----");
  try {
    let {
      currentUser,
      assetId,
      locationId,
      forSelf,
      selectedEmployee,
      currentUsername,
      assetName,
    } = req.body;
    //CHANGE ASSET TO CHECKEDIN FALSE AND OWNER TO USERID
    let sql = `UPDATE "Assets" SET "owner" = ${
      forSelf ? currentUser : selectedEmployee
    }, "locationId" = ${locationId}, "checkedIn" = false WHERE "assetId" = '${assetId}'`;

    await pgClient
      .query(sql)
      .then(async (res2) => {
        //ADD A LOG
        let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log", "assetId") VALUES (${parseInt(
          currentUser
        )}, 'NOW()', 'User with ID:${currentUser} and username: ${currentUsername} has checked out asset with ID:${assetId} and name: ${assetName} ${
          !forSelf
            ? `and assigned ownership to employee with ID:${selectedEmployee}`
            : ""
        } to location:${locationId}', '${assetId}')`;

        await pgClient
          .query(sqlLog)
          .then((res3) => {
            console.log("Log inserted successfully");
          })
          .catch((err) => {
            console.log(`Error adding log: ${err}`);
          });
        res.status(201).json({ message: "Asset checked out" });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to check asset out" });
      });
  } catch (err) {
    console.log(err);
  }
});

//CHECK IN ASSET
router.post(`/check-in`, async (req, res) => {
  console.log("----- CHECKIN ASSET -----");
  try {
    let { currentUser, assetId, locationId, currentUsername, assetName } =
      req.body;
    let sql = `UPDATE "Assets" SET "owner" = NULL, "locationId" = ${locationId}, "checkedIn" = true WHERE "assetId" = '${assetId}'`;
    await pgClient
      .query(sql)
      .then(async (res2) => {
        //ADD A LOG
        let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log", "assetId") VALUES (${parseInt(
          currentUser
        )}, 'NOW()', 'User with ID:${currentUser} and username: ${currentUsername} has checked in asset with ID:${assetId} and name ${assetName} to location: ${locationId}', '${assetId}')`;

        await pgClient
          .query(sqlLog)
          .then((res3) => {
            console.log("Log inserted successfully");
          })
          .catch((err) => {
            console.log(`Error adding log: ${err}`);
          });
        res.status(201).json({ message: "Asset checked in" });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to check asset in" });
      });
  } catch (err) {
    console.log(err);
  }
});

//GET ASSET LOGS BY ASSET ID
router.post("/asset-logs", async (req, res) => {
  console.log("---- ASSET LOGS -----");
  try {
    let { assetId } = req.body;
    let sql = `SELECT * FROM "Logs" WHERE "assetId" = '${assetId}' ORDER BY "date" DESC`;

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

//GET ASSET TYPES
router.get("/asset-types", async (req, res) => {
  console.log("----- ASSET TYPES -----");
  try {
    let sql = 'SELECT * FROM "AssetType"';
    let assetTypes = [];
    await pgClient
      .query(sql)
      .then((res2) => {
        assetTypes = res2.rows;
      })
      .catch((err) => {
        console.log(err);
      });

    return res.status(200).json({ assetTypes: assetTypes });
  } catch (err) {
    console.log(err);
  }
});

//GET ASSET LOCATIONS
router.get("/asset-locations", async (req, res) => {
  console.log("----- ASSET LOCATIONS ------");
  try {
    let sql = 'SELECT * FROM "Location"';
    let locations = [];
    await pgClient
      .query(sql)
      .then((res2) => {
        locations = res2.rows;
      })
      .catch((err) => {
        console.log(err);
      });

    return res.status(200).json({ locations: locations });
  } catch (err) {
    console.log(err);
  }
});

//ADD ASSET TYPE
router.post("/add-type", async (req, res) => {
  console.log("----- ADD ASSET TYPE -----");
  try {
    let { assetName, currentUser } = req.body;
    let assetTypeCapitalised = assetName
      .split(" ")
      .map((word) => {
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      })
      .join(" ");
    let sql = `INSERT INTO "AssetType" ("assetType") VALUES ('${assetTypeCapitalised}')`;
    await pgClient
      .query(sql)
      .then(async (res2) => {
        //ADD A LOG
        let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log") VALUES (${parseInt(
          currentUser
        )}, 'NOW()', 'User with ID:${currentUser} has created the new asset type: ${assetName}')`;

        await pgClient
          .query(sqlLog)
          .then((res3) => {
            console.log("Log inserted successfully");
          })
          .catch((err) => {
            console.log(`Error adding log: ${err}`);
          });
        res.status(201).json({ message: "New asset type added" });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to add asset type" });
      });
  } catch (err) {
    console.log(err);
  }
});

//EDIT ASSET TYPE
router.post("/update-type", async (req, res) => {
  console.log("----- UPDATE ASSET TYPE -----");
  try {
    let { currentUser, assetTypeId, newType } = req.body;
    //CAPITALISE THE ASSET TYPE NAME
    let assetTypeCapitalised = newType
      .split(" ")
      .map((word) => {
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      })
      .join(" ");
    let sql = `UPDATE "AssetType" SET "assetType" = '${assetTypeCapitalised}' WHERE "assetTypeId" = ${assetTypeId}`;
    await pgClient
      .query(sql)
      .then(async (res2) => {
        //ADD A LOG
        let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log") VALUES (${parseInt(
          currentUser
        )}, 'NOW()', 'User with ID:${currentUser} has updated asset type with ID: ${assetTypeId} to ${newType}')`;

        await pgClient
          .query(sqlLog)
          .then((res3) => {
            console.log("Log inserted successfully");
          })
          .catch((err) => {
            console.log(`Error adding log: ${err}`);
          });
        res.status(201).json({ message: "Asset type updated" });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to edit asset type" });
      });
  } catch (err) {
    console.log(err);
  }
});

//ADD LOCATION TYPE
router.post("/add-location", async (req, res) => {
  console.log("----- ADD ASSET LOCATION -----");
  try {
    let { currentUser, assetLocation } = req.body;
    //CAPITALISE THE LOCATION NAME
    let locationCapitalised = assetLocation
      .split(" ")
      .map((word) => {
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      })
      .join(" ");
    let sql = `INSERT INTO "Location" ("locationName") VALUES ('${locationCapitalised}')`;
    await pgClient
      .query(sql)
      .then(async (res2) => {
        //ADD A LOG
        let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log") VALUES (${parseInt(
          currentUser
        )}, 'NOW()', 'User with ID:${currentUser} has created new asset location: ${assetLocation}')`;

        await pgClient
          .query(sqlLog)
          .then((res3) => {
            console.log("Log inserted successfully");
          })
          .catch((err) => {
            console.log(`Error adding log: ${err}`);
          });

        res.status(201).json({ message: "New asset location added" });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to add asset location" });
      });
  } catch (err) {
    console.log(err);
  }
});

//EDIT LOCATION TYPE
router.post("/update-location", async (req, res) => {
  console.log("----- UPDATE ASSET LOCATION -----");
  try {
    let { currentUser, locationId, newLocation } = req.body;
    //CAPITALISE THE LOCATION NAME
    let locationCapitalised = newLocation
      .split(" ")
      .map((word) => {
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      })
      .join(" ");
    let sql = `UPDATE "Location" SET "locationName" = '${locationCapitalised}' WHERE "locationId" = ${locationId}`;

    await pgClient
      .query(sql)
      .then(async (res2) => {
        //ADD A LOG
        let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log") VALUES (${parseInt(
          currentUser
        )}, 'NOW()', 'User with ID:${currentUser} has updated asset location with ID:${locationId} to ${newLocation}')`;

        await pgClient
          .query(sqlLog)
          .then((res3) => {
            console.log("Log inserted successfully");
          })
          .catch((err) => {
            console.log(`Error adding log: ${err}`);
          });
        res.status(201).json({ message: "Asset location updated" });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to update asset location" });
      });
  } catch (err) {
    console.log(err);
  }
});

//GET LAST ASSET HOLDER INFO
router.post("/last-asset-holder", async (req, res) => {
  try {
    let { assetId } = req.body;
    let sql = `SELECT "Logs"."date", "Logs"."userId", "Users"."userName"
    FROM "Logs"
    LEFT JOIN "Users" ON "Logs"."userId" = "Users"."userId"
    WHERE "assetId" = '${assetId}'
    ORDER BY "logId" DESC
    LIMIT 1`;

    await pgClient
      .query(sql)
      .then((res2) => {
        let lastUser = res2.rows[0];

        res.status(200).json({ lastUser: lastUser });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Could not get last user info" });
      });
  } catch (err) {
    console.log(err);
  }
});

//CREATE AN ASSET LIST
router.post("/create-list", async (req, res) => {
  console.log("----- CREATE ASSET LIST -----");
  try {
    let { listName, listLocation, listAssets, currentUser, currentUsername } =
      req.body;
    //Format the Asset List for SQL query

    const jsonArray = listAssets.map((item) => JSON.stringify(item));
    const jsonArrayStr = `Array[${jsonArray
      .map((item) => `'${item.replace(/'/g, "''")}'::json`)
      .join(", ")}]`;
    let sql = `INSERT INTO "Lists" ("name", "assets") VALUES ('${listName}', ${jsonArrayStr})`;

    //Loop through assets and check each of them out with user assinged
    for (let a = 0; a < listAssets.length; a++) {
      let checkedOutSql = `UPDATE "Assets" SET "owner" = ${currentUser}, "locationId" = ${listLocation}, "checkedIn" = false WHERE "assetId" = '${listAssets[a].assetId}'`;
      await pgClient
        .query(checkedOutSql)
        .then(async (res2) => {
          //ADD A LOG
          let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log") VALUES (${parseInt(
            currentUser
          )}, 'NOW()', 'User with ID:${currentUser} has checked out asset with assetID: ${
            listAssets[a].assetId
          } and as part of the list named ${listName} ')`;
          await pgClient
            .query(sqlLog)
            .then((res3) => {
              console.log("Log inserted successfully");
            })
            .catch((err) => {
              console.log(`Error adding log: ${err}`);
            });
        })
        .catch((err) => {
          console.log(err);
          res.status(400).json({
            message: `Unable to check out asset with assetId: ${listAssets[a].assetId}`,
          });
        });
    }

    //Create the asset list
    await pgClient
      .query(sql)
      .then(async (res4) => {
        //ADD A LOG
        let safeListName = listName.replace(/'/g, "''"); // double up single quotes for SQL
        let sqlLog2 = `INSERT INTO "Logs" ("userId", "date", "log") VALUES (${parseInt(
          currentUser
        )}, NOW(), 'User with ID:${currentUser} has created an asset list called ${safeListName}')`;

        await pgClient
          .query(sqlLog2)
          .then((res5) => {
            console.log("Log inserted successfully");
          })
          .catch((err) => {
            console.log(`Error adding log: ${err}`);
          });

        res.status(200).json({ message: "Asset list created" });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to create asset list" });
      });
  } catch (err) {
    console.log(err);
    res.status(400).json({ message: "Could not create asset list" });
  }
});

//GET ALL ASSET LISTS
router.get("/fetch-lists", async (req, res) => {
  console.log("----- FETCH ASSET LISTS -----");
  try {
    let sql = `SELECT * FROM "Lists" WHERE "archived" = false ORDER BY "listId" DESC`;

    await pgClient
      .query(sql)
      .then((res2) => {
        res.status(200).json({ lists: res2.rows });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to fetch asset lists" });
      });
  } catch (err) {
    console.log(err);
    res.status(400).json({ message: "Unable to fetch asset lists" });
  }
});

//ARCHIVE A LIST
router.post("/archive-list", async (req, res) => {
  console.log("----- ARCHIVE A LIST -----");
  try {
    let { listName, listId, currentUser, currentUsername } = req.body;
    let sql = `UPDATE "Lists" SET "archived" = true WHERE "listId" = ${listId}`;

    await pgClient
      .query(sql)
      .then(async (res2) => {
        //ADD A LOG
        let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log") VALUES (${parseInt(
          currentUser
        )}, 'NOW()', 'User with ID:${currentUser} and username: ${currentUsername} has archived list with listID: ${listId} and list name: ${listName} ')`;
        await pgClient
          .query(sqlLog)
          .then((res3) => {
            console.log("Log inserted successfully");
          })
          .catch((err) => {
            console.log(`Error adding log: ${err}`);
          });
        res.status(200).json({ message: "List successfully archived" });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to archive this list" });
      });
  } catch (err) {
    console.log(err);
  }
});

//GET ARCHIVED LISTS
router.get("/get-archived-lists", async (req, res) => {
  console.log("---- GET ALL ARCHIVED LISTS -----");
  try {
    let sql = `SELECT * FROM "Lists" WHERE "archived" = true`;
    await pgClient
      .query(sql)
      .then((res2) => {
        console.log(res2);
        res.status(200).json({ archivedLists: res2.rows });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to get archived lists" });
      });
  } catch (err) {
    console.log(err);
    res.status(400).json({ message: "Unable to get all archived lists" });
  }
});

//EDIT ASSET LIST
router.post("/edit-asset-list", async (req, res) => {
  console.log("----- EDIT ASSET LIST -----");
  try {
    console.log(req.body);
    let { listId, listAssets, currentUser, currentUsername, listName } =
      req.body;

    const jsonArray = listAssets.map((item) => JSON.stringify(item));
    const jsonArrayStr = `Array[${jsonArray
      .map((item) => `'${item.replace(/'/g, "''")}'::json`)
      .join(", ")}]`;
    let sql = `UPDATE "Lists" SET "assets" = ${jsonArrayStr}  WHERE "listId" =
      '${listId}'
    `;
    //Loop through assets and check each of them out with user assinged
    for (let a = 0; a < listAssets.length; a++) {
      let checkedOutSql = `UPDATE "Assets" SET "owner" = ${currentUser}, "locationId" = 4, "checkedIn" = false WHERE "assetId" = '${listAssets[a].assetId}'`;
      await pgClient
        .query(checkedOutSql)
        .then(async (res2) => {
          //ADD A LOG
          let sqlLog = `INSERT INTO "Logs" ("userId", "date", "log") VALUES (${parseInt(
            currentUser
          )}, 'NOW()', 'User with ID:${currentUser} has checked out asset with assetID: ${
            listAssets[a].assetId
          } and as part of the list named ${listName} ')`;
          await pgClient
            .query(sqlLog)
            .then((res3) => {
              console.log("Log inserted successfully");
            })
            .catch((err) => {
              console.log(`Error adding log: ${err}`);
            });
        })
        .catch((err) => {
          console.log(err);
          res.status(400).json({
            message: `Unable to check out asset with assetId: ${listAssets[a].assetId}`,
          });
        });
    }

    await pgClient
      .query(sql)
      .then((res4) => {
        console.log("List successfully updated");
        return res.status(200).json({ message: "List Updated" });
      })
      .catch((err) => {
        console.log(err);
        res.status(400).json({ message: "Unable to edit list" });
      });
  } catch (err) {
    console.log(err);
    res.status(400).json({ message: "Unable to edit list" });
  }
});

//GET ALL COMPANIES
router.get("/companies", async (req, res) => {
  console.log("----- GET ALL COMPANIES ------");

  try {
    const sql = `SELECT * FROM "Company"`;
    const result = await pgClient.query(sql);

    return res.status(200).json({ companies: result.rows });
  } catch (err) {
    console.error("Error fetching companies:", err.message);
    return res.status(500).json({ message: "Unable to get companies" });
  }
});

module.exports = router;
