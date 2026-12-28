// Windows x64 desktop wrapper for the existing browser edition, not the Mac native engine.
const {app,BrowserWindow,session,dialog}=require("electron");
const fs=require("node:fs");
const path=require("node:path");
const {HOST,PORT,verifySite,createStaticServer,listen}=require("./server.cjs");
const origin="http://"+HOST+":"+PORT;
app.setName("Gaziyav");
// Production has a stable, separate profile. The opt-in CI flag uses a fresh Windows runner scratch profile
// for the real .exe smoke, including a second process; never touch an installed user's profile.
const ciProfile=process.env.GITHUB_ACTIONS==="true" && process.argv.includes("--gaziyav-ci") ? process.env.GAZIYAV_CI_PROFILE : undefined;
if(process.argv.includes("--gaziyav-ci") && (!ciProfile||!path.isAbsolute(ciProfile)||!fs.statSync(ciProfile).isDirectory())) throw Error("Invalid CI profile");
const profile=ciProfile||path.join(app.getPath("appData"),"Gaziyav Browser Edition");
fs.mkdirSync(profile,{recursive:true});
app.setPath("userData",profile);
const isLocal=url=>{try{const u=new URL(url);return u.protocol==="http:"&&u.origin===origin&&!u.username&&!u.password;}catch{return false;}};
let windowRef,server;
if(!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance",()=>{
    if(windowRef){if(windowRef.isMinimized()) windowRef.restore();windowRef.focus();}
  });
  app.whenReady().then(async()=>{
    const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,"site-manifest.json"),"utf8"));
    const files=verifySite(path.join(__dirname,"site"),manifest);
    server=createStaticServer(files);
    await listen(server); // No dynamic fallback: a different origin would look like a blank project library.
    const ses=session.defaultSession;
    ses.setPermissionCheckHandler(()=>false);
    ses.setPermissionRequestHandler((_contents,_permission,reply)=>reply(false));
    // Only the disposable CI profile may choose a fixed path for its single ordinary browser download.
    // This is Electron's standard download flow, not an exported buffer copied from DevTools.
    if(ciProfile) {
      const downloads=path.join(path.dirname(ciProfile),"downloads");
      fs.mkdirSync(downloads,{recursive:true});
      ses.on("will-download",(_event,item,contents)=>{
        if(contents===windowRef?.webContents && isLocal(contents.getURL()) && item.getFilename()==="gaziyav-windows-smoke.mp4"){
          item.setSavePath(path.join(downloads,item.getFilename()));
        }
      });
    }
    // A prior worker cannot serve stale editor code. Clearing this storage alone leaves project/media and model caches intact.
    await ses.clearStorageData({origin,storages:["serviceworkers"]});
    windowRef=new BrowserWindow({
      show:false,width:1440,height:900,minWidth:900,minHeight:640,title:"Gaziyav — Windows browser edition",
      autoHideMenuBar:true,backgroundColor:"#0f1013",
      // Use the browser editor's ordinary Download fallback on Windows. The external file chooser is not reliably
      // available in this wrapper. Keep FileSystemAccessOriginPrivate (OPFS) and the sandboxed project store intact.
      webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false,nodeIntegrationInWorker:false,webSecurity:true,webviewTag:false,disableBlinkFeatures:"FileSystemAccessLocal"},
    });
    windowRef.webContents.setWindowOpenHandler(()=>({action:"deny"}));
    const guard=(event,target)=>{if(!isLocal(typeof target==="string"?target:target?.url??event.url)) event.preventDefault();};
    windowRef.webContents.on("will-navigate",guard);
    windowRef.webContents.on("will-redirect",guard);
    windowRef.webContents.on("will-attach-webview",event=>event.preventDefault());
    // Browser saves are asynchronous. Closing a native window must not discard an edit while IndexedDB/OPFS flushes.
    let mayClose=false, awaiting=false;
    windowRef.on("close",event=>{
      if(mayClose) return;
      event.preventDefault();
      if(awaiting) return;
      awaiting=true;
      const win=windowRef;
      (async()=>{
        let saved=false,timer;
        try {
          if(isLocal(win.webContents.getURL())) saved=(await Promise.race([
            win.webContents.executeJavaScript("(async()=>{ const e=window.__studioBridge?.editor?.(); if(!e?.project.getActiveOrNull()) return true; return (await e.save.flush())===true; })()"),
            new Promise(resolve=>{timer=setTimeout(()=>resolve(false),15000);}),
          ]))===true;
        }catch{}finally{clearTimeout(timer);}
        if(win.isDestroyed()) return;
        if(!saved) {
          const answer=await dialog.showMessageBox(win,{type:"warning",title:"Gaziyav",message:"Не удалось подтвердить сохранение проекта.",detail:"Вернитесь в редактор и подождите сохранения или закройте программу без подтверждения сохранения.",buttons:["Вернуться","Закрыть без подтверждения"],defaultId:0,cancelId:0,noLink:true});
          if(answer.response!==1){awaiting=false;return;}
        }
        mayClose=true;win.close();
      })().catch(()=>{awaiting=false;});
    });
    windowRef.once("ready-to-show",()=>windowRef.show());
    await windowRef.loadURL(origin+"/editor/");
    windowRef.on("closed",()=>{windowRef=null;});
  }).catch(error=>{
    dialog.showErrorBox("Gaziyav — не удалось запустить редактор",error?.code==="EADDRINUSE"
      ? "Локальный порт 47931 уже занят. Закройте другую программу, которая его использует, затем запустите Gaziyav. Сохранения не затронуты."
      : "Проверьте целостность папки программы и скачайте выпуск заново.\nПапка проектов не изменялась.\n"+String(error?.message||error));
    app.quit();
  });
  app.on("window-all-closed",()=>app.quit());
  app.on("will-quit",()=>{server?.close();});
}
