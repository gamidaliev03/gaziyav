
  results.branch="dev/chatgpt-118-peer-footer";
  results.probes.live=[];
  results.probes.idle=[];
  results.probes.empty=[];
  const failures=[];
  let assertions=0;
  function check(ok,label){ assertions++;if(!ok)failures.push(label); }
  async function chooseResults(){
    await wait(60);
    await evalJs("document.querySelector('[data-tool-pane-tab=results]').focus();true");
    await pressKey("Enter","Enter",13);
    await wait(40);
    await evalJs("window.__peerNodes={footer:document.querySelector('[data-tool-footer]'),form:document.querySelector('[data-tool-form]'),results:document.querySelector('[data-tool-results]')};true");
  }
  async function emptyCheck(label){
    const row=await evalJs("(()=>{const r=document.querySelector('[data-tool-layout]'),t=document.querySelector('[data-tool-results]');return {collapsed:r.dataset.resultsCollapsed,state:r.dataset.toolResultsState,resultsVisible:!!t&&t.getClientRects().length>0,visibleHeadings:[...document.querySelectorAll('[data-tool-results-heading]')].filter(e=>e.getClientRects().length).length}})()");
    results.probes.empty.push({label,...row});
    check(row.collapsed==="true"&&row.state==="empty"&&!row.resultsVisible&&row.visibleHeadings===0,label+" reserved empty Takes");
  }
  async function keyboardReach(selector,label){
    await evalJs("document.querySelector('[data-tool-pane-tab=results]').focus();true");
    let reached=false;
    for(let n=0;n<24;n++){
      await pressKey("Tab","Tab",9);
      reached=await evalJs("document.activeElement===document.querySelector("+JSON.stringify(selector)+")");
      if(reached)break;
    }
    check(reached,label+" action not in keyboard order");
  }
  async function measure(label,issueSelector,buttonSelector,statusCount){
    for(const [width,height] of [[720,600],[720,320],[1440,900],[720,320]]){
      await setViewport(width,height);
      if(buttonSelector&&width===720)await keyboardReach(buttonSelector,label);
      const row=await evalJs(`(() => {
        const root=document.querySelector('[data-tool-layout]'),f=document.querySelector('[data-tool-footer]'),r=document.querySelector('[data-tool-results]');
        const b=${buttonSelector?"document.querySelector("+JSON.stringify(buttonSelector)+")":"null"};
        if(b)b.scrollIntoView({block:'nearest'});
        const fr=f.getBoundingClientRect(),rr=r.getBoundingClientRect(),rootRect=root.getBoundingClientRect(),br=b?.getBoundingClientRect();
        const hit=br?document.elementFromPoint(br.x+br.width/2,br.y+br.height/2):null;
        const issues=[...root.querySelectorAll(${JSON.stringify(issueSelector)})];
        const status=[...root.querySelectorAll('[role=status]')].filter(e=>e.getClientRects().length);
        return {width:innerWidth,height:innerHeight,pane:root.dataset.toolPane??null,split:root.dataset.toolSplit??null,
          resultsState:root.dataset.toolResultsState,footerCount:root.querySelectorAll('[data-tool-footer]').length,
          issueCount:issues.length,issueVisible:issues.every(e=>e.getClientRects().length>0),statusCount:status.length,
          buttonCount:${buttonSelector?"root.querySelectorAll("+JSON.stringify(buttonSelector)+").length":"0"},
          buttonHit:b?hit===b||b.contains(hit):null,buttonDisabled:b?.disabled??null,
          footerTop:fr.top,footerBottom:fr.bottom,rootBottom:rootRect.bottom,resultsHeight:rr.height,resultsBottom:rr.bottom,
          footerVisible:f.getClientRects().length>0,
          sameNodes:window.__peerNodes.footer===f&&window.__peerNodes.form===document.querySelector('[data-tool-form]')&&window.__peerNodes.results===r,
          overflow:document.documentElement.scrollWidth>innerWidth+1
        };
      })()`);
      results.probes.live.push({label,...row});
      check(row.footerCount===1&&row.footerVisible,label+" footer absent/duplicate "+width+"x"+height);
      check(row.issueCount===1&&row.issueVisible,label+" status absent/duplicate "+width+"x"+height);
      check(row.statusCount===statusCount,label+" role=status duplicate "+width+"x"+height);
      check(!buttonSelector||(row.buttonCount===1&&row.buttonHit&&!row.buttonDisabled),label+" action clipped/duplicated/disabled "+width+"x"+height);
      check(row.footerBottom<=row.rootBottom+1&&!row.overflow,label+" footer overflow "+width+"x"+height);
      check(row.sameNodes&&row.resultsState==="populated",label+" remount or lost existing result "+width+"x"+height);
      check(row.resultsHeight>=40,label+" results squeezed to nothing "+width+"x"+height);
      if(width===720){
        check(row.pane==="results",label+" pane selection changed");
        check(row.resultsBottom<=row.footerTop+1,label+" results overlap footer");
      }
    }
  }
  async function activate(selector){
    await evalJs("document.querySelector("+JSON.stringify(selector)+").focus();true");
    await pressKey("Enter","Enter",13);
    await wait(60);
  }
  async function idle(label){
    const row=await evalJs("(()=>{const root=document.querySelector('[data-tool-layout]'),f=document.querySelector('[data-tool-footer]'),r=document.querySelector('[data-tool-results]');return {pane:root.dataset.toolPane,footerVisible:f.getClientRects().length>0,resultsBottom:r.getBoundingClientRect().bottom,rootBottom:root.getBoundingClientRect().bottom,sameNodes:window.__peerNodes.footer===f&&window.__peerNodes.results===r,keep:root.hasAttribute('data-tool-keep-footer')}})()");
    results.probes.idle.push({label,...row});
    check(row.pane==="results"&&!row.footerVisible&&!row.keep,label+" idle footer did not hide");
    check(Math.abs(row.resultsBottom-row.rootBottom)<=1&&row.sameNodes,label+" idle Results not full height or remounted");
  }

  await evalJs("document.documentElement.style.fontSize='16px'");
  await setViewport(720,600);

  // Enter Results first; a subsequent task must expose the footer without changing that selection.
  await evalJs("window.__qa.mount({view:'voice-audio',connected:true,lang:'ru'})");
  await emptyCheck("Voice");
  await evalJs("window.__qa.setVoiceText('Peer footer preserves this draft');window.__peerVoiceTake()");
  await chooseResults();
  await evalJs("window.__peerVoiceRun('Independent long active status '.repeat(30));true");
  await wait(50);
  await measure("Voice active","[data-generate-running]","[data-generate-running] button",1);
  results.screenshots.voice=await screenshot("peer-footer-voice-720x320.png");
  await activate("[data-generate-running] button");
  await idle("Voice");
  check(await evalJs("document.querySelector('[data-generate-prompt=voice]').value")==="Peer footer preserves this draft","Voice draft changed");

  await setViewport(720,600);
  await evalJs("window.__qa.mount({view:'lipsync',connected:true,selectClip:'interview',lang:'en'})");
  await emptyCheck("Lipsync");
  await evalJs("window.__peerLipsyncTake()");
  await chooseResults();
  const cancelBefore=await evalJs("window.__cancelled||0");
  await evalJs("window.__qa.injectLipsyncRunning()");
  await wait(40);
  await measure("Lipsync active","[data-lipsync-working]","[data-run-stop]",1);
  await activate("[data-run-stop]");
  check(await evalJs("window.__cancelled")===cancelBefore+1,"Lipsync Cancel dispatch count");
  await idle("Lipsync cancelled");
  await evalJs("window.__qa.injectLipsyncError("+JSON.stringify("Не удалось создать результат. Проверьте исходник и повторите. ".repeat(60))+")");
  await wait(40);
  await measure("Lipsync error","[data-lipsync-error]","[data-run-retry]",0);
  results.screenshots.lipsyncError=await screenshot("peer-footer-lipsync-error-720x320.png");
  await activate("[data-run-retry]");
  check(await evalJs("window.__peerRetryCalls")===1,"Lipsync Retry dispatch count");
  await evalJs("window.__qa.clearLipsyncRuns()");
  await wait(40);
  await idle("Lipsync error cleared");

  await setViewport(720,600);
  await evalJs("window.__qa.mount({view:'media-clip-tool',mediaToolKind:'lipsync',connected:true,selectClip:'interview',lang:'ru'}).then(()=>window.__prepareMediaFake())");
  await emptyCheck("MediaClip");
  await evalJs("(()=>{const t=document.querySelector('[data-media-clip-tool-text]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'Peer second take');t.dispatchEvent(new Event('input',{bubbles:true}));})()");
  await wait(40);
  await activate("[data-media-clip-tool-run]");
  await evalJs("window.__mediaRuns[0].resolve(window.__peerMediaAsset())");
  await wait(60);
  await activate("[data-media-clip-tool-run]");
  await chooseResults();
  await measure("MediaClip second take","[data-media-clip-footer] [role=status]","[data-media-clip-cancel]",1);
  await activate("[data-media-clip-cancel]");
  check(await evalJs("window.__mediaRuns[1].options.signal.aborted"),"MediaClip Cancel not propagated");
  await idle("MediaClip cancelled");

  await setViewport(720,600);
  await evalJs("window.__qa.mount({view:'translator',connected:true,selectClip:'interview',lang:'en'})");
  await emptyCheck("Translator");
  await evalJs("window.__peerTranslatorTake()");
  await chooseResults();
  await evalJs("window.__peerTranslatorError(null);window.__peerTranslatorStage('Independent translation '.repeat(40))");
  await wait(40);
  await measure("Translator translation","[data-translator-stage]","[data-translator-stage] + button",1);
  await activate("[data-translator-stage] + button");
  check(await evalJs("window.__peerTranslatorAborted()"),"Translator Cancel not propagated");
  await evalJs("window.__peerTranslatorStage(null)");
  await wait(40);
  await idle("Translator translation cancelled");
  await evalJs("window.__peerTranslatorError("+JSON.stringify("Не удалось распознать речь. Проверьте источник и повторите. ".repeat(80))+")");
  await wait(40);
  await measure("Translator error without script","[data-translator-error]",null,0);
  results.screenshots.translatorError=await screenshot("peer-footer-translator-error-720x320.png");
  // Translator retains its existing retry-through-Create action; no duplicate action is added to Results.
  await activate("[data-tool-pane-tab=create]");
  check(await evalJs("(()=>{const b=document.querySelector('[data-translator-run]');b.scrollIntoView({block:'nearest'});const r=b.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return !b.disabled&&(h===b||b.contains(h))})()"),"Translator Translate retry unreachable in Create");
  await chooseResults();
  await evalJs("window.__peerTranslatorError(null);window.__peerTranslatorHeard()");
  await wait(60);
  await evalJs("window.__peerTranslatorDub(null,true)");
  await wait(40);
  await measure("Translator pending dubbing","[data-translator-footer] [role=status]","[data-translator-footer] [role=status] > button",1);
  results.screenshots.translatorPending=await screenshot("peer-footer-translator-pending-720x320.png");
  await activate("[data-translator-footer] [role=status] > button");
  check(await evalJs("window.__peerTranslatorDubAborted()"),"Translator pending Cancel not propagated");
  await evalJs("window.__peerTranslatorDub(null)");
  await wait(40);
  await idle("Translator pending cancelled");
  await evalJs("window.__qa.injectLipsyncRunning()");
  await wait(40);
  await measure("Translator timeline dubbing","[data-translator-footer] [role=status]","[data-run-stop]",1);
  await activate("[data-run-stop]");
  await idle("Translator timeline cancelled");

  results.probes.runtimeErrors=await evalJs("window.__qa.getErrors()");
  results.assertions=assertions;
  results.independentFailures=failures;
  await evalJs("window.__qa.unmount()");
  results.gitCleanAfter=execFileSync("git",["status","--short","--untracked-files=no"],{cwd:REPO_ROOT,encoding:"utf8"}).trim()==="";
  fs.writeFileSync(RESULTS_PATH,JSON.stringify(results,null,2));
  console.log(JSON.stringify({source:actualCommit,assertions,failures,liveStates:results.probes.live.length,idleStates:results.probes.idle.length,emptyStates:results.probes.empty.length,runtimeErrors:results.probes.runtimeErrors,gitCleanAfter:results.gitCleanAfter},null,2));
  assert.deepEqual(failures,[]);
