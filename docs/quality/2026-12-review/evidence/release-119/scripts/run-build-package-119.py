from pathlib import Path
import os,json,subprocess,time,datetime
base=Path('/Users/comp/Development/gaziyav-review-117');repo=base/'integration119';web=repo/'apps/web';out=base/'evidence119'
head=subprocess.check_output(['git','-C',str(repo),'rev-parse','HEAD'],text=True).strip()
gates=json.loads((out/'gates-119.json').read_text())
assert gates['pass'] and gates['source']==head, 'Require passing gates for the exact source commit'
assert json.loads((repo/'desktop/package.json').read_text())['version']=='1.0.119'
assert not subprocess.check_output(['git','-C',str(repo),'status','--porcelain','--untracked-files=no'],text=True).strip()
env=dict(os.environ);env.update({'PATH':'/Users/comp/.local/node/bin:/Users/comp/Development/gaziyav-agy-lab/bin:'+env.get('PATH',''),'NEXT_TELEMETRY_DISABLED':'1','NEXT_PUBLIC_PUBLIC_RELEASE':'1','MONTAGE_REMOTION_DIR':'/Users/comp/Development/gaziyav-review-117/candidate-118/Gaziyav.app/Contents/Resources/remotion'})
def run(name,args,cwd):
 start=time.monotonic()
 with (out/(name+'.log')).open('w') as log:r=subprocess.run(args,cwd=cwd,env=env,stdout=log,stderr=subprocess.STDOUT)
 receipt={'source':head,'version':'1.0.119','command':args,'exit':r.returncode,'elapsed_s':round(time.monotonic()-start,3),'finished_utc':datetime.datetime.now(datetime.timezone.utc).isoformat()}
 if (web/'.next/BUILD_ID').exists():receipt['build_id']=(web/'.next/BUILD_ID').read_text().strip()
 (out/(name+'.json')).write_text(json.dumps(receipt,indent=2)+'\n');print(json.dumps(receipt),flush=True)
 print('\n'.join((out/(name+'.log')).read_text(errors='replace').splitlines()[-22:]),flush=True)
 if r.returncode:raise SystemExit(r.returncode)
 return receipt
build=run('web-build-119',['/Users/comp/Development/gaziyav-agy-lab/bin/bun','run','build'],web)
required=['.next/standalone','.next/static','public/montage-bundle/bundle.js','public/montage-bundle/bundle.js.map','public/montage-bundle/montage-fonts']
assert all((web/x).exists() for x in required), 'Required build artifact missing'
assert subprocess.check_output(['git','-C',str(repo),'rev-parse','HEAD'],text=True).strip()==head
package=run('package-119',['/bin/zsh',str(base/'package-119.sh')],base)
package['candidate']=str(base/'candidate-119/Gaziyav.app');package['native_acceptance']='pending';(out/'package-119.json').write_text(json.dumps(package,indent=2)+'\n')
print('Candidate119 packaged and signed. No installation or publication performed.',flush=True)
