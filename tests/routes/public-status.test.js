'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const router = require('../../src/routes/public-status');
for (const [state, expected] of [['connected','operational'],['connecting','unavailable'],['error','unknown']]) {
  test('status público do WhatsApp '+state, async t => {
    const app = express();
    app.use(router({ getConnection:()=>state, getBotSock:()=>{
      if(state==='error')throw Error('private');
      return {user:{id:'private'},ws:{isOpen:true}};
    }}));
    const server = app.listen(0,'127.0.0.1');
    await new Promise(resolve=>server.once('listening',resolve));
    t.after(()=>server.close());
    const url='http://127.0.0.1:'+server.address().port+'/';
    const result=await (await fetch(url)).json();
    assert.deepEqual(result,{whatsapp:expected,checkedAt:result.checkedAt});
    assert.ok(Number.isFinite(result.checkedAt));
    assert.deepEqual(await (await fetch(url)).json(),result);
    if(state==='connected'){
      for(let i=0;i<18;i++) await fetch(url);
      assert.equal((await fetch(url)).status,429);
    }
  });
}
