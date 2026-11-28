import {test} from 'node:test'
import assert from 'node:assert/strict'
import {setPasswordFromEmail} from '../src/lib/email-password.ts'

const password = 'fixture-password'
for (const type of ['invite','recovery']) {
  test(type+' password link verifies possession before changing the password', async () => {
    const calls=[]
    const client={auth:{
      verifyOtp:async input=>{calls.push(input);return {data:{session:{}},error:null}},
      updateUser:async input=>{calls.push(input);return {error:null}}
    }}
    assert.equal(await setPasswordFromEmail(client,'#type='+type+'&token_hash=fixture',password,password),null)
    assert.deepEqual(calls,[{token_hash:'fixture',type},{password}])
  })
}
test('invalid purpose, mismatched passwords and used links cannot change an existing session', async () => {
  const client={auth:{verifyOtp:async ()=>({error:{},data:{session:null}}),updateUser:async ()=>assert.fail('unexpected update')}}
  assert.ok(await setPasswordFromEmail(client,'#type=signup&token_hash=fixture',password,password))
  assert.ok(await setPasswordFromEmail(client,'#type=recovery&token_hash=fixture',password,'other'))
  assert.ok(await setPasswordFromEmail(client,'#type=recovery&token_hash=used',password,password))
})
