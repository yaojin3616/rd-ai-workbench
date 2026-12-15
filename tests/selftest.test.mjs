import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {projectSettings,serverSettings} from '../dsh/selftest.mjs'

test('selftest configuration excludes passwords and rejects unsafe deployment paths',()=>{
  assert.deepEqual(serverSettings({login:'deploy',user:'alex',password:'test'},{openId:'ou_test',name:'姚劲'}),{host:'192.168.106.118',login:'deploy',user:'yaojin'})
  const github='https://github.com/dataelem/api'
  assert.equal(projectSettings({project:'other'},github).project,'api')
  assert.deepEqual(projectSettings({appServices:'api web'},github).appServices,['api','web'])
  assert.throws(()=>projectSettings({},''))
  assert.throws(()=>projectSettings({compose:'../compose.yml'},github))
  assert.throws(()=>projectSettings({health:'//another-host/'},github))
  assert.throws(()=>projectSettings({frontend:'dev'},github))
  assert.equal(projectSettings({backendUrl:'https://test.example.com'},github).backendUrl,'https://test.example.com')
  assert.throws(()=>projectSettings({backendUrl:'https://user:password@test.example.com'},github))
})
test('server allocation, release switching and rollback',()=>{
  execFileSync('python3',['-B',fileURLToPath(new URL('./selftest_host.py',import.meta.url))])
})
