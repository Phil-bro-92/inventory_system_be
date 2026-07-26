const { Client } = require('pg');
const dotenv = require('dotenv');
dotenv.config();

let maxClients = 150;

const Pool = require('pg-pool');
const nodemailer = require('nodemailer');


const pgPool = new Pool({
  host: '',
  user: process.env.PG_USER,
  port: PG_PORT,
  password: process.env.PG_PASS,
  database: process.env.PG_DATABASE,
  max: maxClients,
  idleTimeoutMillis: 1500, //closes after 15s idle
  connectionTimeoutMillis: 1500, //closes if query is running for 15s
})

// EVENT when pool adds a new Connection
let connectionCount = 0;

pgPool.on('connect', client => {
  connectionCount ++;

  if (connectionCount >= (maxClients/1.25)){
    console.log('Close to max clients')

  }
})

//EVENT When the pool uses Existing Connection
pgPool.on('acquire', function (client) {
  //console.log("ACQUIRE")
  //console.log(connectionCount);
})

//EVENT When the pool Removes an Existing Connection
pgPool.on('remove', function (client) {
  //console.log("REMOVED");
  connectionCount--;
})

//EVENT When the pool experiences an Error
pgPool.on('error', function (error, client) {
  console.log("ERROR : " + error)
  console.log("CLIENT : " + client)
})


async function query(text) {
  let resp = {};
  await pgPool.query(text)
  .then(async(sqlres) => {
    resp['rows'] = [];
    for (let i = 0; i < sqlres.rows.length; i++){
      const rows = sqlres.rows[i];
      resp['rows'].push(rows)
    }
  }).catch((err) => {
    console.log('QUERY ERROR')
    console.log(err)

    throw err
  })

  return resp;
}

module.exports.endPool = async () => {
  await pgPool.end();
}

module.exports = {
  query,
  pgPool,
}