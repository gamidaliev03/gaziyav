from pathlib import Path
import os,json,datetime,subprocess,plistlib,signal
b=Path('/Users/comp/Development/gaziyav-review-117');r=b/'integration119';out=b/'native119';app=b/'candidate-119/Gaziyav.app'
gates=json.loads((b/'evidence119/gates-119.json').read_text()); package=json.loads((b/'evidence119/package-119.json').read_text())
head=subprocess.check_output(['git','-C',str(r),'rev-parse','HEAD'],text=True).strip()
assert gates['pass'] and gates['source']==head and package['source']==head and package['exit']==0
assert not subprocess.check_output(['git','-C',str(r),'status','--porcelain','--untracked-files=no'],text=True).strip()
identity={'plist':plistlib.loads((app/'Contents/Info.plist').read_bytes())['CFBundleShortVersionString'],'package':json.loads((app/'Contents/Resources/app/package.json').read_text())['version'],'build_id':(app/'Contents/Resources/web/apps/web/.next/BUILD_ID').read_text().strip()}
assert identity=={'plist':'1.0.119','package':'1.0.119','build_id':package['build_id']}
subprocess.run(['codesign','--verify','--deep','--strict',str(app)],check=True)
env=dict(os.environ);env.pop('STUDIO_REAL_USERDATA',None);env.pop('STUDIO_TEST_MODELS',None)
env.update(STUDIO_APP_BUNDLE=str(app),STUDIO_DEBUG_PORT='9721',STUDIO_PORT='3715',STUDIO_TEST_DIR=str(b/'profile119'),STUDIO_TEST_OUT=str(out),STUDIO_LAUNCH_WAIT_S='45',STUDIO_EXTRA_ARGS='--force-color-profile=srgb',STUDIO_TEST_SHOW='1')
assert env['STUDIO_TEST_DIR']==str(b/'profile119') and (b/'profile119/userdata').is_dir()
log=(out/'HARNESS.log').open('w')
p=subprocess.Popen(['/Users/comp/.local/node/bin/node',str(out/'review-visual.mjs')],env=env,stdout=log,stderr=subprocess.STDOUT)
receipt={'source':head,'identity':identity,'bundle':str(app),'harness_pid':p.pid,'profile':env['STUDIO_TEST_DIR'],'rpc':46719,'started_utc':datetime.datetime.now(datetime.timezone.utc).isoformat()}
(out/'HARNESS.json').write_text(json.dumps(receipt,indent=2)+'\n')
active=Path('/Users/comp/Development/gaziyav-weekly-2026-12-11/ACTIVE_WORK.json');d=json.loads(active.read_text());d.update(native_ui_owner='root119 isolated native QA',phase='FIX-119-native-acceptance / DESIGN-120-parallel',heartbeat_utc=receipt['started_utc']);d.setdefault('active_pids',{})['native119_harness']=p.pid;active.write_text(json.dumps(d,indent=2,ensure_ascii=False)+'\n')
print('HARNESS_STARTED',json.dumps(receipt),flush=True)
for sig in [signal.SIGTERM,signal.SIGINT]:signal.signal(sig,lambda s,f:p.send_signal(s))
code=p.wait();log.close();receipt.update(exit=code,finished_utc=datetime.datetime.now(datetime.timezone.utc).isoformat());(out/'HARNESS.json').write_text(json.dumps(receipt,indent=2)+'\n')
d=json.loads(active.read_text())
if d.get('active_pids',{}).get('native119_harness')==p.pid:
 d['active_pids'].pop('native119_harness');d['native_ui_owner']='none; root119 QA closed';d['heartbeat_utc']=receipt['finished_utc'];active.write_text(json.dumps(d,indent=2,ensure_ascii=False)+'\n')
print('HARNESS_EXIT',code,flush=True)
raise SystemExit(code)
