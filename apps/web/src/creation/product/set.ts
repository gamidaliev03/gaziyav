// A small studio set with a fixed camera. The object stays in its original
// proportions. Moving light, a ribbon passing behind and in front of it and
// type are separate planes, all evaluated at the export time of each frame.
export const palettes = {
	carbon: ["#101113","#626362","#fff7e8","#ff6936"],
	chalk: ["#bebbb1","#fffaf1","#181819","#bd3212"],
	clay: ["#6c2618","#ff976a","#fff2e5","#ffd3ac"],
	sage: ["#374137","#c8d5be","#f8f8e8","#e1f695"],
} as const;
type Palette = (typeof palettes)[keyof typeof palettes];
const ease = (n:number) => {
	const f=Math.max(0,Math.min(1,n));
	return f*f*(3-2*f);
};
const tau = Math.PI * 2;

function ribbon(ctx: CanvasRenderingContext2D, time:number, front:boolean, palette:Palette) {
	const speed = (1 - Math.pow(1-time,2)) * 1.78;
	const start = -0.15 + speed - .97 * (1 - ease((time-.6)/.26));
	const end = -0.15 + speed;
	const radius = .65;
	const width = .055;
	const segments = 180;
	function project(turn:number,side:number) {
		const theta = turn*tau;
		const twist = theta*1.5 - time*5;
		const r = radius + side*width*Math.cos(twist);
		const z = r*Math.sin(theta);
		const x = r*Math.cos(theta);
		const y = .19*Math.cos(theta) + .10*Math.sin(theta) + .05*Math.sin(2*theta+time*7)
			+ side*width*Math.sin(twist) + (turn-speed+.5)*.2;
		const k = 2.9/(2.9-z);
		return { x:k*x,y:k*y,z, sheen:.53+.39*Math.sin(twist+2.7*z)+.085*Math.sin(twist*5) };
	}
	for (let i=0;i<segments;i++) {
		const a=start+(end-start)*(i/segments);
		const b=start+(end-start)*((i+1.3)/segments);
		const f=(n:number) => Math.min(ease(n/13),ease((segments-n)/28));
		const p=project(a,f(i));
		if ((p.z > 0) !== front) continue;
		const q=project(a,-f(i)), r=project(b,-f(i+1)), s=project(b,f(i+1));
		ctx.beginPath(); ctx.moveTo(p.x,p.y); ctx.lineTo(q.x,q.y); ctx.lineTo(r.x,r.y); ctx.lineTo(s.x,s.y); ctx.closePath();
		ctx.fillStyle=palette[3]; ctx.fill();
		ctx.fillStyle=p.sheen>.74 ? `rgba(255,248,224,${(p.sheen-.74)*2})` : `rgba(32,11,2,${.7-p.sheen*.9})`;
		ctx.fill();
	}
}

// Transparency added by the segmentation model includes the input margins.
// Crop to the actual subject so portrait photos and square packshots frame alike.
export function bounds(source:ImageBitmap) {
	const canvas = document.createElement("canvas");
	const scale = Math.min(1,420/Math.max(source.width,source.height));
	const w=canvas.width=Math.max(1,Math.round(source.width*scale));
	const h=canvas.height=Math.max(1,Math.round(source.height*scale));
	const ctx=canvas.getContext("2d",{willReadFrequently:true})!;
	ctx.drawImage(source,0,0,w,h);
	const data=ctx.getImageData(0,0,w,h).data;
	let top=h,left=w,right=0,bottom=0;
	for (let y=0;y<h;y++) for(let x=0;x<w;x++) {
		if (data[(y*w+x)*4+3]<45) continue;
		top=Math.min(top,y); bottom=Math.max(bottom,y); left=Math.min(left,x); right=Math.max(right,x);
	}
	canvas.width=canvas.height=1;
	if (right<=left || bottom<=top) throw Error("subject");
	const sx=Math.max(0,left-2)/w*source.width, sy=Math.max(0,top-2)/h*source.height;
	const sw=Math.min(source.width,(right+3)/w*source.width)-sx, sh=Math.min(source.height,(bottom+3)/h*source.height)-sy;
	return {sx,sy,sw,sh};
}

function softShadow(ctx:CanvasRenderingContext2D,x:number,y:number,w:number,h:number,alpha:number) {
	ctx.save();
	ctx.translate(x,y); ctx.scale(w,h);
	const shadow=ctx.createRadialGradient(0,0,0,0,0,1);
	shadow.addColorStop(0,`rgba(0,0,0,${alpha})`);
	shadow.addColorStop(1,"rgba(0,0,0,0)");
	ctx.fillStyle=shadow; ctx.fillRect(-1,-1,2,2); ctx.restore();
}

export function framePainter(canvas:HTMLCanvasElement, subject:ImageBitmap, title:string, theme:string) {
	const palette:Palette = Object.hasOwn(palettes,theme) ? palettes[theme as keyof typeof palettes] : palettes.carbon;
	const ctx=canvas.getContext("2d",{alpha:false})!;
	const {sx,sy,sw,sh}=bounds(subject);
	const {width:w,height:h}=canvas;
	const unit=Math.min(w,h);
	const vertical=w<h;
	const factor=Math.min((vertical ? .69 : .68)*unit/sw, (vertical ? .82 : .57)*unit/sh);
	const ow=sw*factor, oh=sh*factor;
	const centerX=w*.5, centerY=h*(title ? vertical ? .55 : .565 : .5);
	const floor=centerY+oh/2;
	const brand=title.replace(/\s+/g," ").trim();
	const size=Math.round(unit*(vertical ? .16 : .135));
	ctx.font=`700 ${size}px system-ui, sans-serif`;
	const fit = Math.min(size, size*w*.88/Math.max(1,ctx.measureText(brand).width));
	const lettering=`700 ${fit}px system-ui, sans-serif`;
	return (time:number) => {
		const lightX=w*(.27+.39*ease(time/.73));
		const bg=ctx.createRadialGradient(lightX,h*.3,0,lightX,h*.31,Math.max(w,h)*.74);
		bg.addColorStop(0,palette[1]); bg.addColorStop(1,palette[0]);
		ctx.fillStyle=bg; ctx.fillRect(0,0,w,h);
		// A moving softbox plays across the cyclorama, then settles on the product.
		const light=ctx.createLinearGradient(0,floor-oh*.15,0,h);
		light.addColorStop(0,"rgba(255,255,255,0)");
		light.addColorStop(.57,"rgba(255,255,255,.1)");
		light.addColorStop(1,"rgba(255,255,255,.025)");
		ctx.fillStyle=light;ctx.fillRect(0,0,w,h);
		const ribbonTime=ease((time+.08)/.94);
		const strip=(front:boolean) => {
			if (ribbonTime <= 0 || ribbonTime >= 1) return;
			ctx.save();ctx.translate(centerX,centerY);ctx.scale(unit,unit);
			ctx.globalAlpha=ease((time+.08)/.12)*(1-ease((time-.68)/.17));
			ribbon(ctx,ribbonTime,front,palette);
			ctx.restore();
		};
		strip(false);
		softShadow(ctx,centerX+(centerX-lightX)*.24,floor,ow*.89,unit*.044,.46);
		softShadow(ctx,centerX,floor-2,ow*.55,unit*.025,.75);
		ctx.drawImage(subject,sx,sy,sw,sh,centerX-ow/2,centerY-oh/2,ow,oh);
		strip(true);
		if (brand) {
			const amount=ease((time-.42)/.23);
			const baseline=vertical ? h*.20 : h*.185;
			ctx.save();
			ctx.beginPath();ctx.rect(0,0,w,baseline+fit*.28);ctx.clip();
			ctx.font=lettering;ctx.textAlign="center";ctx.fillStyle=palette[2];
			ctx.fillText(brand,centerX,baseline+(1-amount)*fit*1.4);
			ctx.restore();
		}
		ctx.fillStyle=`rgba(9,9,8,${.20*(1-ease(time/.15))})`;
		ctx.fillRect(0,0,w,h);
	};
}
