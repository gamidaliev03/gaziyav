
  results.branch="dev/chatgpt-118-peer-tools";
  results.probes.peerVoiceBreakpoints=[];
  const errors=[];
  function check(condition,reason) { if(!condition) errors.push(reason); }
  await evalJs("document.documentElement.style.fontSize='16px'");
  await evalJs("window.__qa.mount({view:'voice-audio',connected:true,lang:'ru',theme:'dark'})");
  await evalJs("window.__qa.setVoiceText('Проверка сохранения текста при изменении ширины окна.');window.__peerVoiceTA=document.querySelector('[data-generate-prompt=voice]');true");
  for(const fs of [16,20,24]){
    await evalJs("document.documentElement.style.fontSize="+JSON.stringify(fs+"px"));
    for(const [width,height] of [[320,600],[fs*42-1,600],[fs*42,600],[fs*42+1,600],[fs*64,600],[2560,900],[720,320]]){
      await setViewport(width,height);
      const row=await evalJs(`(() => {
       const input=document.querySelector('[data-tool-input]'),controls=document.querySelector('[data-tool-controls]'),body=document.querySelector('[data-tool-form-body]');
       const i=input.getBoundingClientRect(),c=controls.getBoundingClientRect(),b=body.getBoundingClientRect();
       const button=document.querySelector('[data-generate-run=voice]');button.scrollIntoView({block:'nearest'});
       const r=button.getBoundingClientRect(), hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
       return {fs:parseFloat(getComputedStyle(document.documentElement).fontSize),width:innerWidth,height:innerHeight,
        composerWidth:b.width,inputTop:i.top,inputHeight:i.height,inputWidth:i.width,controlsTop:c.top,
        row:Math.abs(i.top-c.top)<2,sameNode:window.__peerVoiceTA===document.querySelector('[data-generate-prompt=voice]'),
        text:document.querySelector('[data-generate-prompt=voice]').value,
        overflow:document.documentElement.scrollWidth>innerWidth+1,
        footerBottom:document.querySelector('[data-tool-footer]').getBoundingClientRect().bottom,
        ctaHit:hit===button||button.contains(hit),
        emptyResults:document.querySelector('[data-tool-layout]').getAttribute('data-results-collapsed')==='true'};
      })()`);
      results.probes.peerVoiceBreakpoints.push(row);
      check(!row.overflow,"Voice overflow "+fs+"/"+width+"/"+height);
      check(row.row===(row.composerWidth>=fs*42-.1),"Wrong Voice breakpoint "+fs+"/"+width);
      check(row.sameNode&&row.text.includes("Проверка сохранения"),"Voice field lost "+fs+"/"+width);
      check(row.ctaHit&&row.footerBottom<=height+1,"Voice CTA clipped "+fs+"/"+width+"/"+height);
      check(row.emptyResults,"Voice reserved empty results");
      check(row.inputHeight<fs*12,"Voice input stretched "+fs+"/"+width);
    }
  }
  await evalJs("document.documentElement.style.fontSize='16px'");
  results.probes.peerLipsyncShort=[];
  for(const [width,height] of [[320,320],[720,320],[720,420],[720,600],[1440,420]]){
    await setViewport(width,height);
    await evalJs("window.__qa.mount({view:'lipsync',connected:true,selectClip:'interview',lang:'ru',theme:'dark'})");
    const error="Не удалось подготовить ролик. Проверьте исходник и подключение сервиса. ".repeat(70);
    await evalJs("window.__qa.injectLipsyncError("+JSON.stringify(error)+")");
    await wait(40);
    const row=await evalJs(`(() => {
      const b=document.querySelector('[data-run-retry]');b.scrollIntoView({block:'nearest'});
      const r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      const f=document.querySelector('[data-tool-footer]').getBoundingClientRect();
      return {width:innerWidth,height:innerHeight,retryBottom:r.bottom,footerBottom:f.bottom,retryHit:hit===b||b.contains(hit),
       alertCount:document.querySelectorAll('[role=alert]').length,overflow:document.documentElement.scrollWidth>innerWidth+1};
    })()`);
    results.probes.peerLipsyncShort.push(row);
    check(row.retryHit&&row.footerBottom<=height+1,"Lipsync Retry clipped "+width+"/"+height);
    check(row.alertCount===1&&!row.overflow,"Lipsync status/overflow "+width+"/"+height);
    if(width===320)results.screenshots.shortLipsync=await screenshot("peer-lipsync-320x320-ru-error.png");
  }
  results.probes.peerVoiceMotion=[];
  await setViewport(720,600);
  for(const pref of ["normal","reduced"]){
    await cdp("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"no-preference"}]});
    await evalJs("window.__qa.mount({view:'voice-audio',connected:true,lang:'en',motion:"+JSON.stringify(pref)+"})");
    await evalJs("window.__peerVoiceRun('Preparing '+ 'a long status '.repeat(100))");
    await wait(40);
    const motion=await evalJs(`(() => {
      const bar=document.querySelector('[data-indeterminate-progress]'),button=document.querySelector('[data-generate-running] button');
      const r=button.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      return {preference:document.documentElement.dataset.gzMotion,animation:getComputedStyle(bar).animationName,
        statusCount:document.querySelectorAll('[role=status]').length,cancelHit:h===button||button.contains(h),
        overflow:document.documentElement.scrollWidth>innerWidth+1,resultsEmpty:document.querySelector('[data-tool-layout]').getAttribute('data-tool-results-state')};
    })()`);
    results.probes.peerVoiceMotion.push(motion);
    check(motion.statusCount===1&&motion.cancelHit&&!motion.overflow,"Voice long status "+pref);
    if(pref==="reduced")check(motion.animation==="none","Voice reduced motion animates");
  }
  await evalJs("document.documentElement.dataset.gzMotion='system'");
  await cdp("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
  results.probes.peerSystemMotion=await evalJs("getComputedStyle(document.querySelector('[data-indeterminate-progress]')).animationName");
  check(results.probes.peerSystemMotion==="none","OS reduced motion animates");
  await cdp("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"no-preference"}]});


  results.probes.persistentFooter=[];
  results.probes.idleResults=[];
  async function measurePersistent(label,buttonSelector,statusSelector){
    const tab=await evalJs("Boolean(document.querySelector('[data-tool-pane-tab=results]'))");
    if(tab){
      await evalJs("document.querySelector('[data-tool-pane-tab=results]').focus();true");
      if(buttonSelector){
        let reachable=false;
        for(let n=0;n<12;n++){
          await pressKey("Tab","Tab",9);
          reachable=await evalJs("document.activeElement===document.querySelector("+JSON.stringify(buttonSelector)+")");
          if(reachable)break;
        }
        check(reachable,label+" Cancel/Retry not keyboard reachable");
      }
    }
    for(const [width,height] of [[720,600],[720,320],[1440,900],[720,600]]){
      await setViewport(width,height);
      const row=await evalJs(`(() => {
       const root=document.querySelector('[data-tool-layout]'),f=document.querySelector('[data-tool-footer]'),r=document.querySelector('[data-tool-results]');
       const status=document.querySelector(${JSON.stringify(statusSelector)}), button=${buttonSelector?("document.querySelector("+JSON.stringify(buttonSelector)+")"):"null"};
       if(button&&button.getClientRects().length)button.scrollIntoView({block:'nearest'});
       const fr=f.getBoundingClientRect(),rr=r.getBoundingClientRect(),br=button?.getBoundingClientRect();
       const hit=br?document.elementFromPoint(br.x+br.width/2,br.y+br.height/2):null;
       return {label:${JSON.stringify(label)},width:innerWidth,height:innerHeight,pane:root.dataset.toolPane??null,
        footerCount:document.querySelectorAll('[data-tool-footer]').length,footerVisible:f.getClientRects().length>0,
        statusCount:document.querySelectorAll(${JSON.stringify(statusSelector)}).length,statusVisible:!!status&&status.getClientRects().length>0,
        footerStatusRoles:f.querySelectorAll('[role=status]').length,
        buttonVisible:button?button.getClientRects().length>0:null,buttonHit:button?hit===button||button.contains(hit):null,
        resultsHeight:rr.height,resultsBottom:rr.bottom,footerTop:fr.top,footerBottom:fr.bottom,
        overflow:document.documentElement.scrollWidth>innerWidth+1};
      })()`);
      results.probes.persistentFooter.push(row);
      check(row.footerCount===1&&row.footerVisible&&row.statusCount===1&&row.statusVisible,label+" hidden/duplicate footer "+width+"/"+height);
      check(!buttonSelector||row.buttonHit,label+" Cancel/Retry clipped "+width+"/"+height);
      check(row.footerBottom<=height+1&&!row.overflow,label+" footer overflow "+width+"/"+height);
      check(row.resultsHeight>=48&&(width!==720||row.resultsBottom<=row.footerTop+1),label+" results lack space "+width+"/"+height);
      if(width===720)check(row.pane==="results",label+" changed selected pane");
    }
  }
  async function measureIdle(label){
    await wait(50);
    const row=await evalJs(`(() => {
     const root=document.querySelector('[data-tool-layout]'),f=document.querySelector('[data-tool-footer]'),r=document.querySelector('[data-tool-results]');
     return {label:${JSON.stringify(label)},pane:root.dataset.toolPane,footerVisible:f.getClientRects().length>0,
      resultsBottom:r.getBoundingClientRect().bottom,rootBottom:root.getBoundingClientRect().bottom};
    })()`);
    results.probes.idleResults.push(row);
    check(row.pane==="results"&&!row.footerVisible&&Math.abs(row.resultsBottom-row.rootBottom)<=1,label+" idle results not restored");
  }

  // Existing take + new active job. The compact Results pane must not erase the only status/Cancel.
  await evalJs("window.__qa.mount({view:'voice-audio',connected:true,lang:'en'})");
  await evalJs("window.__peerVoiceTake();window.__peerVoiceRun('Independent active voice')");
  await wait(70);
  await evalJs("document.querySelector('[data-tool-pane-tab=results]').click()");
  await wait(40);
  results.probes.peerVoiceExistingTake=await evalJs(`(() => {
    const f=document.querySelector('[data-tool-footer]'),s=document.querySelector('[data-generate-running]'),b=s.querySelector('button');
    return {pane:document.querySelector('[data-tool-layout]').getAttribute('data-tool-pane'),
     statusInDOM:!!s,statusVisible:s.getClientRects().length>0,cancelVisible:b.getClientRects().length>0,
     footerDisplay:getComputedStyle(f).display,renderedTakes:document.querySelectorAll('[data-source-result]').length};
  })()`);
  results.screenshots.voiceResultsActive=await screenshot("peer-voice-results-active-720x600.png");
  await measurePersistent("Voice active","[data-generate-running] button","[data-generate-running]");
  await evalJs("document.querySelector('[data-generate-running] button').click()");
  await measureIdle("Voice");
  // Observe instead of hiding the potential regression behind an early assertion.
  await evalJs("window.__qa.mount({view:'media-clip-tool',mediaToolKind:'lipsync',connected:true,selectClip:'interview',lang:'en'}).then(()=>window.__prepareMediaFake())");
  await evalJs("(() => {const e=document.querySelector('[data-media-clip-tool-text]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'Independent active take');e.dispatchEvent(new Event('input',{bubbles:true}));})()");
  await wait(40);
  await evalJs("document.querySelector('[data-media-clip-tool-run]').click()");
  await wait(40);
  await evalJs("window.__mediaRuns[0].resolve(window.__peerMediaAsset())");
  await wait(60);
  await evalJs("document.querySelector('[data-media-clip-tool-run]').click()");
  await wait(40);
  await evalJs("document.querySelector('[data-tool-pane-tab=results]').click()");
  await wait(40);
  results.probes.peerMediaExistingTake=await evalJs(`(() => {
   const f=document.querySelector('[data-tool-footer]'),s=f.querySelector('[role=status]'),b=document.querySelector('[data-media-clip-cancel]');
   return {pane:document.querySelector('[data-tool-layout]').getAttribute('data-tool-pane'),
     activeSignal:!window.__mediaRuns[1].options.signal.aborted,statusInDOM:!!s,statusVisible:!!s&&s.getClientRects().length>0,
     cancelVisible:!!b&&b.getClientRects().length>0,footerDisplay:getComputedStyle(f).display};
  })()`);
  results.screenshots.mediaResultsActive=await screenshot("peer-media-results-active-720x600.png");
  await measurePersistent("MediaClip active","[data-media-clip-cancel]","[data-media-clip-footer] [role=status]");
  await evalJs("document.querySelector('[data-media-clip-cancel]').click()");
  check(await evalJs("window.__mediaRuns[1].options.signal.aborted"),"MediaClip Cancel did not abort");
  await measureIdle("MediaClip");
  await evalJs("window.__qa.mount({view:'lipsync',connected:true,selectClip:'interview',lang:'en'})");
  await evalJs("window.__peerLipsyncTake();window.__qa.injectLipsyncRunning()");
  await wait(50);
  await evalJs("document.querySelector('[data-tool-pane-tab=results]').click()");
  await wait(40);
  await measurePersistent("Lipsync active","[data-run-stop]","[data-lipsync-working]");
  await evalJs("document.querySelector('[data-run-stop]').click()");
  check(await evalJs("window.__cancelled")===1,"Lipsync Cancel did not fire once");
  await measureIdle("Lipsync active");
  await evalJs("window.__qa.injectLipsyncError("+JSON.stringify("Не удалось подготовить ролик. Проверьте исходник и подключение. ".repeat(70))+")");
  await wait(40);
  await measurePersistent("Lipsync error","[data-run-retry]","[data-lipsync-error]");
  results.screenshots.lipsyncResultsError=await screenshot("peer-lipsync-results-error-720x600.png");
  await evalJs("window.__qa.clearLipsyncRuns()");
  await measureIdle("Lipsync error");
  await evalJs("window.__qa.mount({view:'translator',connected:true,selectClip:'interview',lang:'en'})");
  await evalJs("window.__peerTranslatorTake();window.__peerTranslatorError(null);window.__peerTranslatorStage('Independent translation in progress')");
  await wait(60);
  await evalJs("document.querySelector('[data-tool-pane-tab=results]').click()");
  await wait(40);
  await measurePersistent("Translator translation","[data-translator-stage] + button","[data-translator-stage]");
  results.screenshots.translatorResultsActive=await screenshot("peer-translator-results-active-720x600.png");
  await evalJs("document.querySelector('[data-translator-stage] + button').click()");
  check(await evalJs("window.__peerTranslatorAborted()"),"Translator Cancel did not abort");
  await evalJs("window.__peerTranslatorStage(null)");
  await measureIdle("Translator translation");
  await evalJs("window.__peerTranslatorError("+JSON.stringify("Не удалось распознать речь. Проверьте исходник. ".repeat(70))+")");
  await wait(40);
  await measurePersistent("Translator error",null,"[data-translator-error]");
  await evalJs("window.__peerTranslatorError(null)");
  await measureIdle("Translator error");
  await evalJs("window.__peerTranslatorHeard()");
  await wait(60);
  for(const [label,stage,pending] of [["Translator dubbing","Independent dubbing",false],["Translator pending",null,true]]){
    await evalJs("window.__peerTranslatorDub("+JSON.stringify(stage)+","+pending+")");
    await wait(40);
    await measurePersistent(label,"[data-translator-footer] [role=status] > button","[data-translator-footer] [role=status]");
    await evalJs("document.querySelector('[data-translator-footer] [role=status] > button').click()");
    check(await evalJs("window.__peerTranslatorDubAborted()"),label+" Cancel did not abort");
    await evalJs("window.__peerTranslatorDub(null)");
    await measureIdle(label);
  }
  await evalJs("window.__qa.injectLipsyncRunning()");
  await wait(40);
  await measurePersistent("Translator timeline dubbing","[data-run-stop]","[data-translator-footer] [role=status]");
  await evalJs("document.querySelector('[data-run-stop]').click()");
  await measureIdle("Translator timeline dubbing");
  await evalJs("window.__peerTranslatorError("+JSON.stringify("Не удалось создать озвучку. Проверьте подключение. ".repeat(70))+")");
  await wait(40);
  await measurePersistent("Translator dubbed error",null,"[data-translator-error]");
  await evalJs("window.__peerTranslatorError(null)");
  await measureIdle("Translator dubbed error");
  results.probes.runtimeErrors=await evalJs("window.__qa.getErrors()");
  await evalJs("window.__qa.unmount()");
  results.gitCleanAfter=execFileSync("git",["status","--short","--untracked-files=no"],{cwd:REPO_ROOT,encoding:"utf8"}).trim()==="";
  results.independentFailures=errors;
  fs.writeFileSync(RESULTS_PATH,JSON.stringify(results,null,2));
  console.log("PEER EDGE RESULTS: "+RESULTS_PATH);
  console.log(JSON.stringify({failures:errors,voiceExistingTake:results.probes.peerVoiceExistingTake,mediaExistingTake:results.probes.peerMediaExistingTake},null,2));
  assert.deepEqual(errors,[]);
