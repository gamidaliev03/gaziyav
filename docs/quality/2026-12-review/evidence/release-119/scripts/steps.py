import json,sys,urllib.request,datetime,pathlib
root=pathlib.Path('/Users/comp/Development/gaziyav-review-117/native119')
for q in json.load(sys.stdin):
    try:
        def send_rpc(data):
            req=urllib.request.Request('http://127.0.0.1:46719',data=json.dumps(data).encode(),headers={'Content-Type':'application/json'})
            with urllib.request.urlopen(req,timeout=90) as f:return json.load(f)
        if q.get('op')=='clickSelector':
            selector=json.dumps(q['selector'])
            probe=send_rpc({'op':'eval','code':"(() => { const es=[...document.querySelectorAll("+selector+")]; const e=es.find(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0}); if(!e)return null; e.scrollIntoView({block:'nearest',inline:'nearest'}); const r=e.getBoundingClientRect(); const x=r.x+r.width/2,y=r.y+r.height/2; const hit=document.elementFromPoint(x,y);return {x,y,hit:!!hit&&(hit===e||e.contains(hit)),text:e.innerText,rect:r.toJSON()};})()"})
            at=probe.get('result')
            if not probe.get('ok') or not at or not at.get('hit'):raise RuntimeError('Selector click hit guard failed: '+str(probe))
            trace=[probe]
            for typ in ['mousePressed','mouseReleased']:
                trace.append(send_rpc({'op':'send','method':'Input.dispatchMouseEvent','params':{'type':typ,'x':at['x'],'y':at['y'],'button':'left','clickCount':1}}))
            r={'ok':all(x.get('ok') for x in trace),'result':{'target':at,'trace':trace}}
        else:r=send_rpc(q)
    except Exception as e:r={'ok':False,'error':str(e)}
    with (root/'rpc-results.jsonl').open('a') as f:f.write(json.dumps({'utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'q':q,'response':r},ensure_ascii=False)+'\n')
    if q.get('op')=='capture' and r.get('ok'):
        z=r.get('result') or {};summary={'name':q.get('name'),'view':z.get('view'),'body':(z.get('body') or '')[:200]}
    elif q.get('op')=='clickSelector' and r.get('ok'):summary=r.get('result',{}).get('target')
    else:summary=r.get('result',r.get('error'))
    print(json.dumps({'op':q['op'],'label':q.get('label'),'ok':r.get('ok'),'result':summary},ensure_ascii=False),flush=True)
    if not r.get('ok'):break
