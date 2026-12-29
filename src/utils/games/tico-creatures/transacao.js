'use strict';
const mongoose=require('mongoose');
function erroOperacao(code){const error=Error(code);error.code=code;return error;}
function semTransacao(error){return /replica set|standalone|Transaction numbers|does not support transactions/i.test(error?.message||'');}
async function executarTransacao(callback,startSession=()=>mongoose.startSession()){
 let session;try{session=await startSession();let result;await session.withTransaction(async()=>{result=await callback(session)});return result;}
 catch(error){if(semTransacao(error))throw erroOperacao('TRANSACTION_UNAVAILABLE');throw error;}
 finally{if(session)await session.endSession().catch(()=>{});}
}
module.exports={executarTransacao,erroOperacao};
