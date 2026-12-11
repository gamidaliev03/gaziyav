from pathlib import Path
import os,json,subprocess,time,datetime,sys
b=Path('/Users/comp/Development/gaziyav-review-117');r=b/'integration119';out=b/'native119/smoke';out.mkdir(parents=True,exist_ok=True)
app=b/'candidate-119/Gaziyav.app';gates=json.loads((b/'evidence119/gates-119.json').read_text());pkg=json.loads((b/'evidence119/package-119.json').read_text());head=subprocess.check_output(['git','-C',str(r),'rev-parse','HEAD'],text=True).strip()
assert gates['pass'] and gates['source']==head and pkg['source']==head and pkg['exit']==0
assert json.loads((app/'Contents/Resources/app/package.json').read_text())['version']=='1.0.119'
profile=b/'profile119-final-smoke';assert not profile.exists(),'Synthetic smoke directory exists; inspect instead of reusing blindly'
env=dict(os.environ);env.pop('STUDIO_REAL_USERDATA',None);env.pop('STUDIO_TEST_MODELS',None)
env.update(STUDIO_APP_BUNDLE=str(app),STUDIO_DEBUG_PORT='9722',STUDIO_PORT='3722',STUDIO_TEST_DIR=str(profile),STUDIO_TEST_OUT=str(out),STUDIO_LAUNCH_WAIT_S='45',STUDIO_EXTRA_ARGS='--force-color-profile=srgb')
cmd=['/Users/comp/.local/node/bin/node',str(r/'desktop/test/smoke.mjs')];start=time.monotonic()
with (out/'smoke.log').open('w') as f:p=subprocess.run(cmd,env=env,stdout=f,stderr=subprocess.STDOUT)
receipt={'source':head,'bundle':str(app),'build_id':pkg['build_id'],'exit':p.returncode,'elapsed_s':round(time.monotonic()-start,3),'command':cmd,'test_dir':str(profile),'log':str(out/'smoke.log'),'finished_utc':datetime.datetime.now(datetime.timezone.utc).isoformat()}
(out/'receipt.json').write_text(json.dumps(receipt,indent=2)+'\n');print('SMOKE',json.dumps(receipt),flush=True);print((out/'smoke.log').read_text()[-5000:],flush=True)
if p.returncode:raise SystemExit(p.returncode)
raise SystemExit(subprocess.run([sys.executable,str(b/'run-native-119.py')]).returncode)
