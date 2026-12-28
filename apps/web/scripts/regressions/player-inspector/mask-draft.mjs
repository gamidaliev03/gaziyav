// Real Inspector shape picker, mask text/number fields, and the committed clip. No synthetic media decoding.
export async function runCases({ evalJs, cdp, openView, shot }) {
	await openView("inspector",{lang:"en",width:1000,height:900,inspectorWidth:510,motion:"reduced"});
	const wait = async (fn,label) => {
		const end = Date.now()+4000; do { if(await fn()) return; await new Promise(r=>setTimeout(r,25)); } while(Date.now()<end);
		throw Error("Timeout: "+label);
	};
	const point = (selector, index=0) => evalJs(`(() => {
		const n=[...document.querySelectorAll(${JSON.stringify(selector)})].filter(n=>n.getBoundingClientRect().width>0)[${index}];
		if(!n)return null; n.scrollIntoView({block:"center",inline:"nearest"});
		const r=n.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};
	})()`);
	const click = async (selector,index=0) => {
		await wait(()=>point(selector,index),selector); const p=await point(selector,index);
		for(const type of ["mousePressed","mouseReleased"]) await cdp("Input.dispatchMouseEvent",{...p,type,button:"left",clickCount:1});
	};
	const key = async (key,code,windowsVirtualKeyCode) => {
		for(const type of ["keyDown","keyUp"]) await cdp("Input.dispatchKeyEvent",{type,key,code,windowsVirtualKeyCode});
	};
	const edit = async (selector,parts,exit,code,index=0) => {
		await click(selector,index);
		await cdp("Input.dispatchKeyEvent",{type:"rawKeyDown",key:"a",code:"KeyA",windowsVirtualKeyCode:65,modifiers:4,commands:["selectAll"]});
		await cdp("Input.dispatchKeyEvent",{type:"keyUp",key:"a",code:"KeyA",windowsVirtualKeyCode:65,modifiers:4});
		for(const text of parts) await cdp("Input.insertText",{text});
		await key(exit,exit,code);
	};
	const state=()=>evalJs("window.__PLAYER_INSPECTOR_QA__.maskState()");
	await click('[data-inspector-tab-button="effects"]');
	const group='[data-inspector-section="masks"] [data-inspector-group="masks"] button[aria-expanded="false"]';
	if(await point(group)) await click(group);
	await click('[data-mask-shape="text"]');
	const text='[data-inspector-row="mask.content"] textarea';
	const size='[data-inspector-row="mask.fontSize"] input';
	await wait(()=>point(text),"text mask inspector visible");
	const result=[];
	const before=await state();
	await edit(text,["2+2"],"Tab",9);
	let s=await state();
	result.push({name:"Text mask preserves literal arithmetic",pass:s.params.content==="2+2" && s.history===before.history+1, saved:s.params.content,history:s.history});
	const entered=s;
	await edit(text,["Temporary"],"Escape",27);
	// Leave the field normally if the older build failed to close it on Esc.
	if(await evalJs(`document.activeElement===document.querySelector(${JSON.stringify(text)})`)) await key("Tab","Tab",9);
	s=await state();
	result.push({name:"Text mask Escape keeps original, no extra Undo",pass:s.params.content===entered.params.content && s.history===entered.history, saved:s.params.content,history:s.history});
	const beforeNumber=s;
	await edit(size,["40","+"],"Enter",13);
	s=await state();
	result.push({name:"Mask size rejects unfinished number",pass:s.params.fontSize===beforeNumber.params.fontSize && s.history===beforeNumber.history, saved:s.params.fontSize,history:s.history});
	// Two adjacent fields in this row: letter spacing then line height.
	const prev=s;
	await edit('[data-inspector-row="mask.spacing"] input',["2,5"],"Enter",13,1);
	s=await state();
	result.push({name:"Russian decimal comma in mask line height",pass:s.params.lineHeight===2.5 && s.history===prev.history+1,saved:s.params.lineHeight,history:s.history});
	const screenshot=await shot("mask-draft-fields.png");
	if(result.some(x=>!x.pass))throw Error("Mask draft regression: "+JSON.stringify(result));
	return result.map(({name,...details})=>({name,status:"PASS",details:{...details,screenshot}}));
}
