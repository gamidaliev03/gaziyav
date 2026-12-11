from pathlib import Path
import os, json, datetime, subprocess, plistlib, time, hashlib
BASE = Path('/Users/comp/Development/gaziyav-review-117')
REPO = BASE / 'integration119'
TARGET = Path('/Applications/Gaziyav.app')
CANDIDATE = BASE / 'candidate-119/Gaziyav.app'
STAGE = Path('/Applications/.Gaziyav-stage-1.0.119.app')
BACKUP = Path('/Users/comp/Development/gaziyav-weekly-2026-12-11/backups/Gaziyav-1.0.118-before-119.app')
OUT = BASE / 'native119/post-install'
OUT.mkdir(parents=True, exist_ok=True)
native = json.loads((BASE / 'native119/ACCEPTANCE.json').read_text())
SOURCE = native['source']
BUILD = native['identity']['build_id']
assert native['version'] == '1.0.119' and native['pass']
def identity(path):
    return {
        'plist': plistlib.loads((path / 'Contents/Info.plist').read_bytes())['CFBundleShortVersionString'],
        'package': json.loads((path / 'Contents/Resources/app/package.json').read_text())['version'],
        'build_id': (path / 'Contents/Resources/web/apps/web/.next/BUILD_ID').read_text().strip(),
    }
def verify_signature(path):
    p = subprocess.run(['codesign', '--verify', '--deep', '--strict', str(path)], capture_output=True, text=True)
    if p.returncode: raise RuntimeError(p.stderr)
def running_target():
    rows = subprocess.check_output(['ps', '-axo', 'pid,ppid,args'], text=True).splitlines()
    return [r.strip() for r in rows if str(TARGET) + '/Contents/' in r]
def ensure_closed():
    running = running_target()
    if running: raise RuntimeError('Installed app is in use; no process was stopped: ' + json.dumps(running))
native = json.loads((BASE / 'native119/ACCEPTANCE.json').read_text())
gates = json.loads((BASE / 'evidence119/gates-119.json').read_text())
assert native['pass'] and native['source'] == SOURCE and gates['pass'] and gates['source'] == SOURCE
assert subprocess.check_output(['git','rev-parse','HEAD'], cwd=REPO, text=True).strip() == SOURCE
assert not subprocess.check_output(['git','status','--porcelain','--untracked-files=no'], cwd=REPO, text=True).strip()
expected = {'plist':'1.0.119','package':'1.0.119','build_id':BUILD}
assert identity(CANDIDATE) == expected
assert not TARGET.is_symlink()
old = identity(TARGET)
assert old['plist'] == '1.0.118' and old['package'] == '1.0.118'
assert not STAGE.exists() and not BACKUP.exists()
verify_signature(CANDIDATE)
verify_signature(TARGET)
ensure_closed()
BACKUP.parent.mkdir(parents=True, exist_ok=True)
assert os.stat(TARGET.parent).st_dev == os.stat(BACKUP.parent).st_dev, 'Atomic backup requires same filesystem'
subprocess.run(['/bin/cp','-cR',str(CANDIDATE),str(STAGE)], check=True)
assert identity(STAGE) == expected
verify_signature(STAGE)
ensure_closed()
receipt = {'source':SOURCE,'version':'1.0.119','candidate':str(CANDIDATE),'target':str(TARGET),'backup':str(BACKUP),'previous':old,'started_utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'user_app_was_closed':True,'forced_process_termination':False,'user_data_modified':False}
(OUT / 'install-start.json').write_text(json.dumps(receipt, indent=2)+'\n')
os.rename(TARGET, BACKUP)
try:
    os.rename(STAGE, TARGET)
    assert identity(TARGET) == expected
    verify_signature(TARGET)
except Exception as error:
    # Do not leave a rejected new bundle in Applications after a post-move validation error.
    # Never displace an app that the user has since opened.
    receipt.update(install_validation_error=str(error))
    try:
        ensure_closed()
        if TARGET.exists():
            rejected=BASE/'candidate-119/Gaziyav-install-validation-rejected.app'
            assert not rejected.exists()
            os.rename(TARGET,rejected)
            receipt['rejected_bundle']=str(rejected)
        os.rename(BACKUP,TARGET)
        receipt['rolled_back']=True
    except Exception as rollback_error:
        receipt['rollback_blocked']=str(rollback_error)
    (OUT/'install-receipt.json').write_text(json.dumps(receipt,indent=2)+'\n')
    raise
receipt.update(installed_identity=identity(TARGET),installed_utc=datetime.datetime.now(datetime.timezone.utc).isoformat())
(OUT / 'install-receipt.json').write_text(json.dumps(receipt,indent=2)+'\n')
print('INSTALLED',json.dumps(receipt),flush=True)
env = os.environ.copy()
env.pop('STUDIO_REAL_USERDATA',None)
env.pop('STUDIO_TEST_MODELS',None)
env.update(STUDIO_APP_BUNDLE=str(TARGET),STUDIO_DEBUG_PORT='9724',STUDIO_PORT='3724',STUDIO_TEST_DIR=str(BASE/'profile119-post-install'),STUDIO_TEST_OUT=str(OUT),STUDIO_LAUNCH_WAIT_S='45',STUDIO_EXTRA_ARGS='--force-color-profile=srgb')
cmd = ['/Users/comp/.local/node/bin/node', str(REPO/'desktop/test/smoke.mjs')]
start = time.monotonic()
with (OUT/'smoke.log').open('w') as log:
    p = subprocess.run(cmd,env=env,stdout=log,stderr=subprocess.STDOUT)
receipt.update(post_install_exit=p.returncode,post_install_elapsed_s=round(time.monotonic()-start,3),post_install_command=cmd,post_install_profile=env['STUDIO_TEST_DIR'],post_install_log=str(OUT/'smoke.log'),finished_utc=datetime.datetime.now(datetime.timezone.utc).isoformat())
if p.returncode:
    ensure_closed()
    failed=BASE/'candidate-119/Gaziyav-post-install-rejected.app'
    assert not failed.exists()
    os.rename(TARGET,failed)
    os.rename(BACKUP,TARGET)
    receipt.update(rolled_back=True,failed_bundle=str(failed))
else:
    receipt.update(pass_=True,rolled_back=False)
(OUT/'install-receipt.json').write_text(json.dumps(receipt,indent=2)+'\n')
print('POST_INSTALL',json.dumps(receipt),flush=True)
print((OUT/'smoke.log').read_text()[-7000:],flush=True)
raise SystemExit(p.returncode)
