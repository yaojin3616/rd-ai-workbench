import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {syncTargetBranch} from '../dsh/branch-sync.mjs'

test('target branch sync merges clean updates and preserves dirty work and conflicts',async t=>{
 const root=await mkdtemp(join(tmpdir(),'target-sync-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const repo=join(root,'repo'),remote=join(root,'remote.git'),worktree=join(root,'task')
 const git=(cwd,...args)=>execFileSync('git',['-C',cwd,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
 execFileSync('git',['init',repo],{stdio:'ignore'});execFileSync('git',['init','--bare',remote],{stdio:'ignore'})
 git(repo,'config','user.name','Test');git(repo,'config','user.email','test@example.com')
 await writeFile(join(repo,'file'),'initial');git(repo,'add','.');git(repo,'commit','-m','initial')
 git(repo,'remote','add','origin',remote);git(repo,'push','origin','HEAD:release')
 git(repo,'worktree','add','-b','task',worktree)
 const env={path:worktree,branch:'task',remote:'origin',baseBranch:'release'}
 await writeFile(join(repo,'file'),'remote');git(repo,'commit','-am','remote');git(repo,'push','origin','HEAD:release')
 await writeFile(join(worktree,'dirty'),'local')
 assert.equal((await syncTargetBranch(env,{allowDirty:true})).state,'dirty')
 await assert.rejects(syncTargetBranch(env),/未提交/)
 await rm(join(worktree,'dirty'))
 assert.equal((await syncTargetBranch(env)).changed,true)
 assert.equal((await syncTargetBranch(env)).state,'current')
 await writeFile(join(worktree,'file'),'task change');git(worktree,'commit','-am','task')
 await writeFile(join(repo,'file'),'another remote');git(repo,'commit','-am','remote again');git(repo,'push','origin','HEAD:release')
 await assert.rejects(syncTargetBranch(env),/冲突/)
 assert.ok(git(worktree,'rev-parse','MERGE_HEAD'))
 assert.match(git(worktree,'status','--porcelain'),/UU file/)
})
