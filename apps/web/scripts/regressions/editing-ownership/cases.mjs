export async function runCases({ evalJs, cdp, openView, baseline }) {
 const results = [];
 const delay = () => new Promise(r => setTimeout(r, 80));
 const state = () => evalJs('window.__EDIT_QA__.snapshot()');
 const check = (value, message) => { if (!value) throw new Error(message); };
 const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
 async function focus(selector) {
  return evalJs(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw new Error('Missing target');el.focus();return document.activeElement===el})()`);
 }
 async function click(selector) {
  const p = await evalJs(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw new Error('Missing click target');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();const x=r.x+r.width/2,y=r.y+r.height/2;const hit=document.elementFromPoint(x,y);if(!hit||!e.contains(hit))throw new Error('Target is occluded: '+e.outerHTML.slice(0,90)+' by '+hit?.outerHTML.slice(0,90));return {x,y}})()`);
  for (const type of ['mousePressed','mouseReleased']) await cdp('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...p});
  await delay();
 }
 async function key(key, options = {}) {
  const code = key === ' ' ? 'Space' : key;
  const virtual = key === 'Enter' ? 13 : key === 'Escape' ? 27 : key === ' ' ? 32 : 0;
  // Include character data: keydown/up without Enter text is not a valid default button-activation control.
  const chars = key === 'Enter' ? { text:'\r', unmodifiedText:'\r' } : key === ' ' ? {text:' ',unmodifiedText:' '} : {};
  await cdp('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:virtual,nativeVirtualKeyCode:virtual,...chars,...options});
  await cdp('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:virtual,nativeVirtualKeyCode:virtual,...options});
  await delay();
 }
 async function fixture(view, lang='ru') { await openView(view,{lang}); await evalJs('Boolean(window.__EDIT_QA__)'); }
 async function cropDraft() { await click('[data-qa-open-crop]'); await click('[data-crop-ratio="9:16"]'); }
 async function pastePreview(mode='over') { await click(mode==='over'?'[data-qa-start-paste]':'[data-qa-start-replace]'); check((await state()).preview,'Preview missing'); }
 const versionsCancel = '[data-editor-versions] [data-dialog-footer] button:not([data-open-version-copy])';
 async function test(name, fn) { try { const evidence = await fn(); results.push({name,status:'PASS',evidence}); } catch(e) {results.push({name,status:'FAIL',error:String(e.stack||e)});} }

 await test('Crop: focused Cancel + Enter discards draft (RU)', async()=>{
  await fixture('crop'); const before=await state(); await cropDraft(); check(await focus('[data-crop-cancel]'),'Cancel focus'); await key('Enter'); const after=await state();
  check(!after.cropDialog,'Crop stayed open'); check(same(after.clips,before.clips),'Cancel Enter changed the timeline'); return {before,after};
 });
 await test('Crop: mouse Cancel negative control', async()=>{
  await fixture('crop'); const before=await state(); await cropDraft(); await click('[data-crop-cancel]'); const after=await state();
  check(!after.cropDialog && same(after.clips,before.clips),'Mouse Cancel changed timeline or stayed open'); return {before,after};
 });
 await test('Source: Timeline clip click closes source after real RU DOM translation', async()=>{
  await fixture('source'); await click('[data-qa-open-source]'); const before=await state(); check(before.source==='landscape','Source missing'); check(before.timelineLabel==='Таймлайн','RU DOM translation not applied');
  await click('[data-qa-timeline-clip]'); const after=await state(); check(after.source===null,'Source remained after RU Timeline click'); return {before,after};
 });
 await test('Source: EN clip-click negative control', async()=>{
  await fixture('source','en'); await click('[data-qa-open-source]'); const before=await state(); check(before.timelineLabel==='Timeline','Expected EN label'); await click('[data-qa-timeline-clip]'); const after=await state();
  check(after.source===null,'EN Timeline click did not close'); return {before,after};
 });
 await test('Paste: Versions Cancel + Enter leaves pending sparse preview intact', async()=>{
  await fixture('paste'); const before=await state(); await pastePreview(); await click('[data-qa-versions]'); check((await state()).versions,'Versions missing'); check(await focus(versionsCancel),'Cancel focus'); await key('Enter'); const after=await state();
  check(after.preview && same(after.clips,before.clips),'Modal Enter committed pending paste'); check(!after.versions,'Versions did not close'); return {before,after};
 });
 await test('Paste: Versions mouse Cancel negative control', async()=>{
  await fixture('paste'); const before=await state(); await pastePreview(); await click('[data-qa-versions]'); await click(versionsCancel); const after=await state();
  check(after.preview && same(after.clips,before.clips) && !after.versions,'Mouse Cancel control failed'); return {before,after};
 });
 if (baseline) return results;

 await test('Crop: Reset Enter changes draft only', async()=>{
  await fixture('crop'); const before=await state(); await cropDraft(); check(await focus('[data-crop-reset]'),'Reset focus'); await key('Enter'); const after=await state();
  check(after.cropDialog && same(after.clips,before.clips),'Reset Enter committed/closed'); return {before,after};
 });
 await test('Crop: preset Enter does not confirm the dialog', async()=>{
  await fixture('crop','en'); const before=await state(); await click('[data-qa-open-crop]'); await focus('[data-crop-ratio="9:16"]'); await key('Enter'); const after=await state();
  check(after.cropDialog && same(before.clips,after.clips),'Preset Enter committed draft'); return {before,after};
 });
 await test('Crop: Confirm Enter applies once and Undo restores prior crop', async()=>{
  await fixture('crop'); const before=await state(); await cropDraft(); await focus('[data-crop-confirm]'); await key('Enter'); const after=await state(); check(!after.cropDialog && !same(before.clips,after.clips),'Confirm did not apply');
  await evalJs('window.__EDIT_QA__.undo()'); await delay(); const undo=await state(); check(same(before.clips,undo.clips),'Undo did not restore exact clip'); return {before,after,undo};
 });
 await test('Crop: Cancel Space and Escape do not edit', async()=>{
  await fixture('crop'); const before=await state(); await cropDraft(); await focus('[data-crop-cancel]'); await key(' '); const space=await state(); check(!space.cropDialog && same(space.clips,before.clips),'Cancel Space failed');
  await cropDraft(); await key('Escape'); const escape=await state(); check(!escape.cropDialog && same(escape.clips,before.clips),'Crop Escape failed'); return {before,space,escape};
 });
 await test('Source: outside pointer preserves source; focused RU Timeline owns playback', async()=>{
  await fixture('source'); await click('[data-qa-open-source]'); await click('[data-qa-outside]'); const outside=await state(); check(outside.source==='landscape','Outside click closed source');
  await focus('[data-qa-timeline-clip]'); const focused=await state(); check(focused.source==='landscape' && focused.sourceShowing===false,'Source still owns Timeline focus'); return {outside,focused};
 });
 await test('Source: ruler/empty targets and live EN→RU language switch', async()=>{
  await fixture('source','en'); await evalJs("window.__EDIT_QA__.setLanguage('ru')"); await click('[data-qa-open-source]'); check((await state()).timelineLabel==='Таймлайн','Live locale did not translate');
  await click('[data-qa-timeline-ruler]'); const ruler=await state(); check(ruler.source===null,'Ruler did not close source'); await click('[data-qa-open-source]'); await click('[data-qa-timeline-empty]'); const empty=await state(); check(empty.source===null,'Empty Timeline did not close source'); return {ruler,empty};
 });
 await test('Paste: Replace Range respects Versions Cancel Enter (EN)', async()=>{
  await fixture('paste','en'); const before=await state(); await pastePreview('replace'); await click('[data-qa-versions]'); await focus(versionsCancel); await key('Enter'); const after=await state();
  check(!after.versions && after.preview && same(after.clips,before.clips),'Range paste captured modal Enter'); return {before,after};
 });
 await test('Paste: modal Escape closes dialog, keeps pending edit', async()=>{
  await fixture('paste'); const before=await state(); await pastePreview(); await click('[data-qa-versions]'); await focus(versionsCancel); await key('Escape'); const after=await state();
  check(!after.versions && after.preview && same(after.clips,before.clips),'Preview captured modal Escape'); return {before,after};
 });
 await test('Paste: own Cancel Enter activates natively without committing', async()=>{
  await fixture('paste'); const before=await state(); await pastePreview(); await focus('[data-paste-preview-cancel]'); await key('Enter'); const after=await state();
  check(!after.preview && same(after.clips,before.clips),'Own Cancel Enter failed'); return {before,after};
 });
 await test('Paste: own Apply Enter commits exactly one Undo step', async()=>{
  await fixture('paste'); const before=await state(); await pastePreview(); await focus('[data-paste-preview-commit]'); await key('Enter'); const after=await state();
  check(!after.preview && after.clips[0].mediaId==='portrait','Own Apply did not paste'); await evalJs('window.__EDIT_QA__.undo()'); await delay(); const undo=await state(); check(same(before.clips,undo.clips),'Apply was not one reversible operation'); return {before,after,undo};
 });
 await test('Paste: unowned Enter commits and unowned Escape only cancels', async()=>{
  await fixture('paste'); const before=await state(); await pastePreview(); await focus('[data-qa-timeline-empty]'); await key('Enter'); const commit=await state(); check(!commit.preview && commit.clips[0].mediaId==='portrait','Background Enter did not commit');
  await evalJs('window.__EDIT_QA__.undo()'); await delay(); await pastePreview(); await focus('[data-qa-timeline-empty]'); await key('Escape'); const cancel=await state(); check(!cancel.preview && same(before.clips,cancel.clips),'Background Escape mutated timeline'); return {before,commit,cancel};
 });
 await test('Paste: input Enter, composing Enter and already-prevented Enter do not commit', async()=>{
  await fixture('paste'); const before=await state(); await pastePreview(); await focus('[data-qa-input]'); await key('Enter'); const input=await state(); check(input.preview && same(input.clips,before.clips),'Input Enter committed');
  await focus('[data-qa-timeline-empty]'); await evalJs('window.__EDIT_QA__.composingEnter()'); await delay(); const composing=await state(); check(composing.preview && same(composing.clips,before.clips),'IME Enter committed');
  await evalJs('window.__EDIT_QA__.preventedEnter()'); await delay(); const prevented=await state(); check(prevented.preview && same(prevented.clips,before.clips),'Prevented Enter committed'); return {before,input,composing,prevented};
 });
 return results;
}
