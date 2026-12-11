from pathlib import Path
import json, subprocess, re, sys, datetime
base=Path('/Users/comp/Development/gaziyav-review-117/native119')
records=re.findall(r'UI_READY (\{.*\})', (base/'HARNESS.log').read_text()); assert records
pid=int(json.loads(records[-1])['pid'])
cmd=subprocess.check_output(['ps','-p',str(pid),'-o','comm='],text=True).strip()
assert cmd.startswith('/Users/comp/Development/gaziyav-review-117/candidate-119/Gaziyav.app/Contents/MacOS/'),cmd
op=sys.argv[1] if len(sys.argv)>1 else 'inspect'
# Keep the PID predicate in every path. AX references returned through variables
# can collapse to a same-name application, which is ambiguous with multiple QA copies.
prefix='tell application "System Events"\n tell (first application process whose unix id is '+str(pid)+')\n if unix id is not '+str(pid)+' then error "Wrong process"\n'
if op=='inspect':
 script=prefix+'''if count of sheets of window 1 is not 1 then error "Expected one real native sheet"
return {unix id, name of window 1, value of every static text of sheet 1 of window 1, name of every button of sheet 1 of window 1}
end tell
end tell'''
elif op=='click':
 label=sys.argv[2]
 assert label in ['Keep Open','Try Saving Again','Close Without Saving','Оставить открытым','Повторить сохранение','Закрыть без сохранения']
 script=prefix+'if count of sheets of window 1 is not 1 then error "Expected one real native sheet"\nclick button "'+label+'" of sheet 1 of window 1\nreturn "clicked exact native sheet button"\nend tell\nend tell'
elif op=='quit':
 script=prefix+'click menu item "Quit Gaziyav" of menu 1 of menu bar item "Gaziyav" of menu bar 1\nreturn "clicked exact native Quit menu"\nend tell\nend tell'
else: raise ValueError(op)
r=subprocess.run(['/usr/bin/osascript','-e',script],capture_output=True,text=True,timeout=12)
receipt={'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'pid':pid,'op':op,'args':sys.argv[2:],'exit':r.returncode,'stdout':r.stdout,'stderr':r.stderr}
with (base/'native-dialog-actions.jsonl').open('a') as f:f.write(json.dumps(receipt,ensure_ascii=False)+'\n')
print(json.dumps(receipt,ensure_ascii=False,indent=2))
raise SystemExit(r.returncode)
