import { parseArgs } from 'node:util'
import { Workbench } from '../dsh/workbench.mjs'
import { Selftest } from '../dsh/selftest.mjs'

const {values,positionals}=parseArgs({allowPositionals:true,options:{
  root:{type:'string'},task:{type:'string'},expected:{type:'string'},
}})
const operation=positionals[0]
if(!values.root||!values.task||!['status','deploy','logs','rollback'].includes(operation)){
  console.error('用法 node scripts/selftest.mjs --root <工作台数据目录> --task <任务ID> status|deploy|logs|rollback [--expected <发布目录名>]')
  process.exit(1)
}
const runner=new Selftest(new Workbench(values.root))
try{
  const result=await runner.run({taskId:values.task,operation,expected:values.expected})
  console.log(JSON.stringify(result,null,2))
}catch(error){
  console.error(error.message)
  process.exitCode=1
}finally{runner.dispose()}
