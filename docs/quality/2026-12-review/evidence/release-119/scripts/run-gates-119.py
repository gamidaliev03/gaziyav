from pathlib import Path
import os, json, subprocess, time, datetime, concurrent.futures
base=Path('/Users/comp/Development/gaziyav-review-117')
repo=base/'integration119'; web=repo/'apps/web'; out=base/'evidence119'; out.mkdir(exist_ok=True)
prior=json.loads((base/'evidence/gates-118.json').read_text())['selected_tests']
extra=[
'src/export/__tests__/rs119-stream-close-lifecycle.test.ts',
'src/timeline/__tests__/toolbar-responsive-119.test.ts',
'src/timeline/__tests__/toolbar-parent-layout-peer-119.test.ts',
'src/jobs/__tests__/activity-compact-119.test.ts',
'src/jobs/__tests__/activity-peer-119.test.ts',
'src/subtitles/__tests__/captions-progress-layout.test.ts',
'src/components/editor/panels/assets/views/__tests__/d5-creative-panels.test.ts',
]
selected=sorted(set(prior+extra))
missing=[p for p in selected if not (web/p).is_file()]
assert not missing, missing
head=subprocess.check_output(['git','-C',str(repo),'rev-parse','HEAD'],text=True).strip()
assert json.loads((repo/'desktop/package.json').read_text())['version']=='1.0.119'
assert not subprocess.check_output(['git','-C',str(repo),'status','--porcelain','--untracked-files=no'],text=True).strip(), 'Tracked source must be committed before final gates'
node='/Users/comp/.local/node/bin/node'; bun='/Users/comp/Development/gaziyav-agy-lab/bin/bun'
env=dict(os.environ); env['PATH']=str(Path(node).parent)+':'+str(Path(bun).parent)+':'+env.get('PATH',''); env['NEXT_TELEMETRY_DISABLED']='1'
receipt={'source':head,'started_utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'selected_tests':selected,'checks':[]}
(out/'gates-119.json').write_text(json.dumps(receipt,indent=2)+'\n')
def run(name,args,cwd=None,extra_env=None):
 start=time.monotonic(); log=out/(name+'.log')
 with log.open('w') as f:
  r=subprocess.run(args,cwd=cwd or web,env={**env,**(extra_env or {})},stdout=f,stderr=subprocess.STDOUT)
 result={'name':name,'command':args,'exit':r.returncode,'elapsed_s':round(time.monotonic()-start,3),'log':str(log)}
 print(json.dumps(result),flush=True)
 print('\n'.join(log.read_text(errors='replace').splitlines()[-8:]),flush=True)
 return result
jobs=[('combined-regression-119',[bun,'test','--timeout','60000',*selected]),('typecheck-119',[node,'node_modules/typescript/bin/tsc','--noEmit','--incremental','false']),('strict-i18n-119',[bun,'scripts/i18n-missing.mjs','--strict'])]
jobs += [
 ('desktop-close-119',[node,'--test','desktop/test/close-guard.test.cjs','desktop/test/close-durability.test.cjs'],repo),
 ('lipsync-preflight-119',[bun,'apps/web/scripts/regressions/lipsync-preflight/run.mjs'],repo,{'GAZIYAV_QA_EVIDENCE':str(out/'lipsync-preflight')}),
 ('inspector-author-119',[bun,'apps/web/scripts/regressions/player-inspector/run.mjs'],repo,{'GAZIYAV_TEST_OUTPUT':str(out/'inspector-author')}),
 ('inspector-peer-119',[bun,'apps/web/scripts/regressions/player-inspector/run.mjs'],repo,{'GAZIYAV_TEST_HARNESS':'peer-harness-119.tsx','GAZIYAV_TEST_CASES':'peer-cases-119.mjs','GAZIYAV_TEST_OUTPUT':str(out/'inspector-peer')}),
 ('captions-peer-119',[bun,'apps/web/scripts/regressions/captions-peer/run.mjs'],repo,{'GAZIYAV_TEST_OUTPUT':str(out/'captions-peer')}),
]
with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
 futures=[pool.submit(run,*job) for job in jobs]
 for f in concurrent.futures.as_completed(futures):
  receipt['checks'].append(f.result());(out/'gates-119.json').write_text(json.dumps(receipt,indent=2)+'\n')
receipt['finished_utc']=datetime.datetime.now(datetime.timezone.utc).isoformat()
receipt['unchanged_source']=subprocess.check_output(['git','-C',str(repo),'rev-parse','HEAD'],text=True).strip()==head
receipt['pass']=receipt['unchanged_source'] and all(c['exit']==0 for c in receipt['checks'])
(out/'gates-119.json').write_text(json.dumps(receipt,indent=2)+'\n')
print(json.dumps({'source':head,'test_files':len(selected),'pass':receipt['pass']}),flush=True)
raise SystemExit(0 if receipt['pass'] else 1)
