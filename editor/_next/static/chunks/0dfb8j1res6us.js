(globalThis.TURBOPACK||(globalThis.TURBOPACK=[])).push(["object"==typeof document?document.currentScript:void 0,896714,e=>{"use strict";function t(...e){return e}let a=t("video","image","graphic"),r=t("video","audio"),n=t("video","image","text","sticker","graphic");e.s(["MASKABLE_ELEMENT_TYPES",0,a,"RETIMABLE_ELEMENT_TYPES",0,r,"VISUAL_ELEMENT_TYPES",0,n])},567157,e=>e.a(async(t,a)=>{try{var r=e.i(205087),n=t([r]);[r]=n.then?(await n)():n;let i={"pro.fx.handheld":"studio.handheld","pro.fx.pushIn":"studio.kenBurns","pro.fx.tiltShift":"kadr.effect.tiltShift","pro.fx.neonEdges":"kadr.effect.neon","pro.fx.filmGrain":"studio.grain","pro.fx.oldFilm":"kadr.effect.oldFilm","pro.fx.halftone":"kadr.effect.halftone","pro.fx.posterize":"kadr.effect.posterize","pro.fx.thermal":"kadr.effect.thermal","pro.fx.nightVision":"kadr.effect.nightVision","pro.fx.comic":"kadr.effect.comic","kadr.effect.chromatic":"studio.rgbSplit","kadr.effect.strobe":"studio.flash","pro.fx.leakWarm":"studio.lightLeak","pro.fx.leakPink":"studio.lightLeak","pro.fx.leakBlue":"studio.lightLeak","pro.fx.flashIn":"studio.flash","pro.fx.strobe":"studio.flash","pro.fx.colorFlash":"studio.flash","pro.fx.duotonePink":"kadr.effect.duotone","pro.fx.duotoneTeal":"kadr.effect.duotone","pro.fx.neonEdgesCyan":"kadr.effect.neon","pro.fx.mirrorH":"kadr.effect.mirror","pro.fx.mirrorV":"kadr.effect.mirror","pro.fx.kaleido6":"kadr.effect.kaleidoscope","pro.fx.kaleido8":"kadr.effect.kaleidoscope","pro.fx.letterbox239":"kadr.effect.letterbox","pro.fx.letterbox185":"kadr.effect.letterbox","pro.fx.vignetteSoft":"studio.vignette","pro.fx.chromaticAberration":"studio.rgbSplit","pro.fx.radialBlur":"studio.zoomBlur","pro.fx.earthquake":"studio.shake","pro.fx.vibrate":"studio.shake","pro.fx.impact":"studio.shake","pro.fx.motionBlurV":"pro.fx.motionBlur","pro.fx.tiles2":"pro.fx.tiles","pro.fx.tiles3":"pro.fx.tiles"};class l extends r.DefinitionRegistry{constructor(){super("effect")}has(e){return super.has(e)||e in i&&super.has(i[e])}get(e){return!super.has(e)&&e in i?super.get(i[e]):super.get(e)}}let o=new l;e.s(["effectsRegistry",0,o]),a()}catch(e){a(e)}},!1),963144,e=>{"use strict";let t=new Set,a=0;function r(){let e=0;for(let a of t)try{a(),e++}catch{}return a++,e}let n=new Set;function i(e){for(let t of n)try{t(e)}catch{}("warning"===e||"critical"===e)&&r()}{let e=window.studioApp;e?.onMemoryPressure?.(i);let n=window;n.__studioMemory={...n.__studioMemory??{},relieve:r,signal:i,caches:()=>t.size,relieved:()=>a}}e.s(["onMemoryPressure",0,function(e){return t.add(e),()=>t.delete(e)},"onPressureLevel",0,function(e){return n.add(e),()=>n.delete(e)}])},724978,e=>{"use strict";var t=e.i(68207);let a=e=>e<0?0:e>1?1:e,r=(e,t,a)=>e+(t-e)*a;function n([e,t,a]){let r=Math.max(e,t,a),i=r-Math.min(e,t,a),l=0;return i>1e-6&&(l=(r===e?(t-a)/i%6:r===t?(a-e)/i+2:(e-t)/i+4)*60)<0&&(l+=360),[l,r<=0?0:i/r,r]}let i=(e,t,a)=>{let r,n=((r=Math.abs(e-t)%360)>180?360-r:r)/Math.max(a,1);return n>=1?0:.5+.5*Math.cos(Math.PI*n)};function l(e,t,a){if(0===t)return e;let n=1+6*Math.abs(t),i=1/(1+Math.exp(-n*(0-a))),l=1/(1+Math.exp(-n*(1-a))),o=(1/(1+Math.exp(-n*(e-a)))-i)/(l-i);return t>0?r(e,o,t):r(e,a+(e-a)*(1+.6*t),1)}function o(e,t){if(e<=t)return e;let a=1-t,r=(e-t)/a,n=(1.3-t)/a;return r>=n?1:t+a*(1-Math.exp(-1.4*r))/(1-Math.exp(-1.4*n))}function s(e,t,r,n){let i=n.pivot??.45,s=n.contrast??0,u=l(a(e),s,i)+Math.max(0,e-1),c=l(a(t),s,i)+Math.max(0,t-1),f=l(a(r),s,i)+Math.max(0,r-1),m=n.crush??0;m>0&&(u=Math.max(0,(u-m)/(1-m)),c=Math.max(0,(c-m)/(1-m)),f=Math.max(0,(f-m)/(1-m)));let d=n.fade??0;d>0&&(u=d+u*(1-.6*d),c=d+c*(1-.6*d),f=d+f*(1-.6*d));let h=n.knee??.78,p=.2126*u+.7152*c+.0722*f;if(p>1e-4){let e=o(p,h)/p;u*=e,c*=e,f*=e}let v=Math.max(u,c,f);if(v>1){let e=.2126*u+.7152*c+.0722*f,t=e>=1?1:(v-1)/(v-e);u+=(e-u)*t,c+=(e-c)*t,f+=(e-f)*t}let g=h+(1-h)*.5;return[o(u,g),o(c,g),o(f,g)]}let u=[{id:"g.blockbuster",name:"Blockbuster",category:"Movies",theme:"action",contrast:.45,temp:.1,sat:1.05,shadows:[-.05,.03,.08],highs:[.07,.02,-.06],skin:.75},{id:"g.tealOrangePro",name:"Teal & Orange Pro",category:"Movies",theme:"city",contrast:.35,sat:1.1,hue:[[200,60,-10],[35,30,-5]],shadows:[-.06,.04,.09],highs:[.09,.03,-.07],skin:.8},{id:"g.noir",name:"Noir",category:"Movies",theme:"city-night",mono:[.35,.55,.1],contrast:.7,crush:.05,knee:.85},{id:"g.fincher",name:"Green Thriller",category:"Movies",theme:"city",contrast:.3,sat:.75,temp:-.1,tint:-.35,shadows:[-.02,.05,.02],highs:[.04,.05,-.03],fade:.03},{id:"g.pastelFrame",name:"Pastel Symmetry",category:"Movies",theme:"travel",contrast:-.2,fade:.08,sat:.9,temp:.15,mids:[.04,0,.03],hue:[[120,50,-15]],satAt:[[30,40,1.15],[200,50,.8]]},{id:"g.neonSciFi",name:"Neon Sci-Fi",category:"Movies",theme:"city-night",contrast:.4,sat:1.25,temp:-.3,tint:.3,shadows:[.02,-.02,.1],highs:[.08,-.02,.06],hue:[[30,40,-20]]},{id:"g.bleachBypass",name:"Bleach Bypass",category:"Movies",theme:"action",bleach:.8,contrast:.25,sat:.85},{id:"g.dayForNight",name:"Day for Night",category:"Movies",theme:"nature",night:.9,contrast:.2,crush:.02},{id:"g.desertEpic",name:"Desert Epic",category:"Movies",theme:"travel",contrast:.35,temp:.45,sat:.95,highs:[.06,.03,-.05],shadows:[.02,0,-.02],hue:[[200,50,15]]},{id:"g.matrix",name:"Code Green",category:"Movies",theme:"tech",contrast:.4,sat:.7,tint:-.7,shadows:[-.03,.04,-.01],highs:[-.02,.06,0],skin:.4},{id:"g.westernDust",name:"Western Dust",category:"Movies",theme:"travel",contrast:.3,temp:.55,sat:.7,fade:.05,highs:[.07,.03,-.04]},{id:"g.coldWar",name:"Cold Steel",category:"Movies",theme:"city",contrast:.35,temp:-.45,sat:.6,shadows:[-.03,0,.05],skin:.7},{id:"g.romance",name:"Romance",category:"Movies",theme:"wedding",contrast:.1,temp:.25,tint:.15,sat:.95,fade:.04,highs:[.05,.02,.01]},{id:"g.horror",name:"Dread",category:"Movies",theme:"city-night",contrast:.5,sat:.5,temp:-.2,tint:-.2,crush:.04,shadows:[-.02,.02,.03]},{id:"g.superhero",name:"Hero",category:"Movies",theme:"sports",contrast:.5,sat:1.25,vib:.3,highs:[.04,.02,-.03],skin:.8},{id:"g.indie",name:"Indie",category:"Movies",theme:"portrait",contrast:-.1,fade:.06,sat:.85,temp:.1,mids:[.02,.01,-.01]},{id:"g.landscapeCool",name:"Cool Landscape 100",category:"Film",theme:"nature",contrast:.3,temp:-.15,sat:1.1,satAt:[[120,50,1.15],[210,50,1.2]],hue:[[90,40,10]]},{id:"g.slide64",name:"Slide 64",category:"Film",theme:"travel",contrast:.45,sat:1.25,crush:.03,satAt:[[0,30,1.2],[210,50,1.15]],highs:[.02,.01,-.02]},{id:"g.tungsten800",name:"Tungsten 800 Night",category:"Film",theme:"city-night",contrast:.3,temp:-.35,sat:1.1,highs:[.1,0,-.04],shadows:[-.02,.02,.06],hue:[[0,30,8]]},{id:"g.crossProcess",name:"Cross Process",category:"Film",theme:"fashion",cross:.85,sat:1.1},{id:"g.expired",name:"Expired Film",category:"Film",theme:"travel",contrast:-.1,fade:.1,temp:.2,tint:.2,sat:.8,shadows:[.03,0,.05],highs:[.05,.04,-.04]},{id:"g.instant",name:"Instant Print",category:"Film",theme:"kids",contrast:-.15,fade:.09,temp:.15,sat:.85,mids:[.02,.03,0],highs:[.04,.04,0]},{id:"g.superEight",name:"Super 8",category:"Film",theme:"travel",contrast:.2,temp:.35,sat:.9,fade:.07,highs:[.06,.03,-.03],knee:.7},{id:"g.cineNeg",name:"Cine Negative",category:"Film",theme:"portrait",contrast:-.05,fade:.05,sat:.9,shadows:[-.02,.02,.04],highs:[.04,.02,-.01],skin:.85},{id:"g.goldenStock",name:"Gold 200",category:"Film",theme:"travel",contrast:.25,temp:.4,sat:1.05,highs:[.07,.04,-.03],satAt:[[50,30,1.2]]},{id:"g.chrome",name:"Chrome",category:"Film",theme:"cars",contrast:.4,sat:.9,temp:-.1,highs:[.02,.02,.04],satAt:[[0,40,1.15],[210,40,1.15]]},{id:"g.seventies",name:"70s",category:"Retro",theme:"music",contrast:.05,fade:.08,temp:.4,sat:.85,tint:.1,shadows:[.04,.02,-.02],highs:[.06,.04,-.05],hue:[[120,60,-20]]},{id:"g.eighties",name:"80s",category:"Retro",theme:"music",contrast:.3,sat:1.2,tint:.3,shadows:[.03,-.02,.08],highs:[.07,0,.05]},{id:"g.camcorder",name:"90s Camcorder",category:"Retro",theme:"kids",contrast:.15,sat:1.1,temp:-.05,tint:-.1,fade:.05,knee:.68,mids:[0,.02,.02]},{id:"g.y2k",name:"Y2K",category:"Retro",theme:"fashion",contrast:.2,sat:1.15,temp:-.2,tint:.25,highs:[.03,.03,.08],fade:.03},{id:"g.sixties",name:"60s Print",category:"Retro",theme:"fashion",contrast:.1,fade:.07,sat:.95,temp:.2,shadows:[0,.03,.04],satAt:[[0,30,1.2]]},{id:"g.vhsColor",name:"VHS Colour",category:"Retro",theme:"kids",contrast:.1,sat:1.2,fade:.06,knee:.66,tint:.15,shadows:[0,0,.05]},{id:"g.oldPhoto",name:"Old Photo",category:"Retro",theme:"portrait",mono:[.3,.59,.11],contrast:.1,fade:.1,shadows:[.06,.02,-.03],highs:[.1,.06,-.02]},{id:"g.technicolor",name:"Three-Strip",category:"Retro",theme:"fashion",contrast:.3,sat:1.35,satAt:[[0,30,1.25],[120,40,1.2],[220,40,1.2]]},{id:"g.moody",name:"Moody",category:"Mood",theme:"nature",contrast:.35,exposure:-.25,sat:.75,temp:-.1,crush:.02,shadows:[-.02,.01,.03],highs:[.03,.02,0],skin:.7},{id:"g.darkForest",name:"Dark Forest",category:"Mood",theme:"nature",contrast:.3,exposure:-.3,sat:.8,hue:[[100,50,25]],satAt:[[100,60,.7]],shadows:[-.02,.03,.02]},{id:"g.brightAiry",name:"Bright & Airy",category:"Life",theme:"wedding",exposure:.3,contrast:-.2,fade:.04,sat:.9,temp:.08,highs:[.02,.02,.02],knee:.72,skin:.9},{id:"g.dreamy",name:"Dreamy",category:"Mood",theme:"wedding",exposure:.15,contrast:-.25,fade:.08,sat:.85,tint:.15,highs:[.05,.03,.04]},{id:"g.melancholy",name:"Melancholy",category:"Mood",theme:"city",contrast:.1,sat:.55,temp:-.25,fade:.05,shadows:[-.01,.01,.04]},{id:"g.warmGlow",name:"Warm Glow",category:"Mood",theme:"portrait",contrast:.1,temp:.4,sat:1,highs:[.06,.03,-.02],knee:.7,skin:.85},{id:"g.coldMorning",name:"Cold Morning",category:"Mood",theme:"nature",contrast:.15,temp:-.4,sat:.85,fade:.04,highs:[0,.02,.05]},{id:"g.goldenHour",name:"Golden Hour",category:"Mood",theme:"nature",contrast:.2,temp:.55,sat:1.1,highs:[.08,.04,-.03],shadows:[.02,0,-.02],skin:.8},{id:"g.blueHour",name:"Blue Hour",category:"Mood",theme:"city-night",contrast:.25,temp:-.5,sat:1.05,shadows:[-.02,0,.06],highs:[.04,.02,0]},{id:"g.stormy",name:"Stormy",category:"Mood",theme:"nature",contrast:.45,exposure:-.2,sat:.6,temp:-.2,crush:.03},{id:"g.faded",name:"Faded",category:"Mood",theme:"fashion",contrast:-.15,fade:.12,sat:.8},{id:"g.muted",name:"Muted",category:"Mood",theme:"business",contrast:.05,sat:.65,fade:.04},{id:"g.lavender",name:"Lavender",category:"Mood",theme:"beauty",contrast:-.05,tint:.35,temp:-.05,fade:.05,sat:.9,highs:[.03,0,.05]},{id:"g.mint",name:"Mint",category:"Mood",theme:"beauty",contrast:-.05,tint:-.3,temp:-.1,fade:.05,sat:.9,highs:[0,.04,.03]},{id:"g.peach",name:"Peach",category:"Mood",theme:"beauty",contrast:-.1,temp:.25,tint:.15,fade:.05,sat:.95,highs:[.05,.03,.01]},{id:"g.cyberpunk",name:"Cyberpunk",category:"Mood",theme:"gaming",contrast:.45,sat:1.35,tint:.45,temp:-.25,shadows:[.03,-.03,.1],highs:[.1,-.02,.04],hue:[[60,40,-30]]},{id:"g.vaporwave",name:"Vaporwave",category:"Mood",theme:"music",contrast:.1,fade:.05,sat:1.2,tint:.5,temp:-.15,shadows:[.02,-.02,.08],highs:[.06,0,.06]},{id:"g.underwater",name:"Underwater",category:"Mood",theme:"travel",contrast:.1,temp:-.6,tint:-.2,sat:.95,shadows:[-.04,.03,.06]},{id:"g.weddingSoft",name:"Wedding Soft",category:"Life",theme:"wedding",exposure:.2,contrast:-.15,fade:.05,temp:.12,sat:.92,knee:.7,skin:.95},{id:"g.weddingFilm",name:"Wedding Film",category:"Life",theme:"wedding",contrast:.05,fade:.06,temp:.18,sat:.9,highs:[.04,.03,0],satAt:[[120,50,.8]],skin:.9},{id:"g.lifestyle",name:"Lifestyle",category:"Life",theme:"fashion",exposure:.1,contrast:.1,sat:1.05,vib:.2,temp:.08,skin:.85},{id:"g.cleanSkin",name:"Clean Skin",category:"Life",theme:"beauty",exposure:.1,contrast:.05,sat:1,satAt:[[25,25,.85]],skin:1},{id:"g.vlog",name:"Vlog",category:"Life",theme:"travel",contrast:.2,sat:1.12,vib:.25,temp:.05},{id:"g.minimal",name:"Minimal",category:"Life",theme:"business",exposure:.15,contrast:0,sat:.8,fade:.03},{id:"g.office",name:"Office",category:"Life",theme:"business",contrast:.15,temp:-.1,sat:.9,highs:[0,.01,.03]},{id:"g.realEstate",name:"Bright Interior",category:"Life",theme:"real-estate",exposure:.35,contrast:.1,temp:.05,sat:1.05,knee:.7,vib:.2},{id:"g.fitness",name:"Fitness",category:"Life",theme:"fitness",contrast:.45,sat:.9,temp:-.05,crush:.02,skin:.6},{id:"g.foodWarm",name:"Food Warm",category:"Food",theme:"food",contrast:.25,temp:.3,sat:1.15,vib:.3,satAt:[[10,30,1.15],[40,30,1.15]],skin:.3},{id:"g.foodFresh",name:"Food Fresh",category:"Food",theme:"food",exposure:.1,contrast:.2,sat:1.15,satAt:[[100,50,1.25],[0,25,1.1]],temp:.05},{id:"g.bakery",name:"Bakery",category:"Food",theme:"food",contrast:.15,temp:.4,sat:1.05,highs:[.05,.03,-.02],fade:.03},{id:"g.coffee",name:"Coffee",category:"Food",theme:"food",contrast:.3,temp:.3,sat:.85,exposure:-.1,shadows:[.03,.01,-.02]},{id:"g.dessert",name:"Dessert",category:"Food",theme:"food",exposure:.15,contrast:.05,tint:.15,sat:1.1,fade:.03},{id:"g.darkFood",name:"Dark Food",category:"Food",theme:"food",contrast:.45,exposure:-.25,sat:1.05,crush:.03,temp:.15},{id:"g.product",name:"Product Pop",category:"Food",theme:"tech",contrast:.3,sat:1.2,vib:.35,knee:.75},{id:"g.tropical",name:"Tropical",category:"Travel",theme:"travel",contrast:.25,temp:.1,sat:1.25,hue:[[200,40,-12]],satAt:[[180,50,1.35]]},{id:"g.mountain",name:"Mountain Air",category:"Travel",theme:"nature",contrast:.3,temp:-.15,sat:1.05,satAt:[[210,50,1.2]],highs:[0,.01,.03]},{id:"g.city",name:"City Day",category:"Travel",theme:"city",contrast:.3,sat:1,temp:-.05,shadows:[-.02,0,.03],highs:[.03,.02,0]},{id:"g.autumn",name:"Autumn",category:"Travel",theme:"nature",contrast:.2,temp:.3,sat:1.1,hue:[[90,50,-30]],satAt:[[30,40,1.3]]},{id:"g.winter",name:"Winter",category:"Travel",theme:"nature",exposure:.15,contrast:.15,temp:-.35,sat:.8,highs:[0,.02,.05]},{id:"g.safari",name:"Safari",category:"Travel",theme:"travel",contrast:.25,temp:.45,sat:.95,satAt:[[100,50,.8]],highs:[.05,.03,-.03]},{id:"g.seaside",name:"Seaside",category:"Travel",theme:"travel",exposure:.15,contrast:.1,temp:-.05,sat:1.1,satAt:[[195,40,1.3]],fade:.02},{id:"g.neonNight",name:"Neon Night",category:"Night",theme:"city-night",contrast:.35,sat:1.3,temp:-.2,tint:.25,shadows:[0,0,.06],highs:[.06,0,.05]},{id:"g.streetLights",name:"Street Lights",category:"Night",theme:"city-night",contrast:.3,temp:.2,sat:1.1,shadows:[-.02,.01,.05],highs:[.08,.04,-.02]},{id:"g.midnight",name:"Midnight",category:"Night",theme:"city-night",exposure:-.2,contrast:.35,temp:-.45,sat:.9,crush:.02},{id:"g.concert",name:"Concert",category:"Night",theme:"music",contrast:.45,sat:1.35,tint:.2,crush:.03,highs:[.05,0,.04]},{id:"g.party",name:"Party",category:"Night",theme:"music",contrast:.35,sat:1.3,tint:.35,temp:.1,highs:[.06,0,.05]},{id:"g.gamer",name:"Gamer RGB",category:"Night",theme:"gaming",contrast:.4,sat:1.4,tint:.3,temp:-.3,shadows:[.02,0,.08]},{id:"g.sportsNight",name:"Stadium",category:"Night",theme:"sports",contrast:.4,sat:1.15,temp:-.1,highs:[.02,.03,.04],crush:.02},{id:"g.bwSoft",name:"B&W Soft",category:"Mono",theme:"portrait",mono:[.3,.59,.11],contrast:-.1,fade:.05},{id:"g.bwHigh",name:"B&W High Contrast",category:"Mono",theme:"sports",mono:[.35,.55,.1],contrast:.8,crush:.04},{id:"g.bwRedFilter",name:"B&W Red Filter",category:"Mono",theme:"nature",mono:[.75,.25,0],contrast:.4},{id:"g.sepia",name:"Sepia",category:"Mono",theme:"portrait",mono:[.3,.59,.11],contrast:.1,shadows:[.05,.02,-.04],highs:[.08,.05,-.02],fade:.04},{id:"g.selenium",name:"Selenium",category:"Mono",theme:"city",mono:[.3,.6,.1],contrast:.3,shadows:[.02,-.01,.04],highs:[.02,.01,0]},{id:"g.cyanotype",name:"Cyanotype",category:"Mono",theme:"nature",mono:[.25,.55,.2],contrast:.2,shadows:[-.06,0,.08],highs:[-.02,.02,.06]},{id:"g.silverScreen",name:"Silver Screen",category:"Mono",theme:"fashion",mono:[.3,.6,.1],contrast:.45,knee:.85,fade:.02},{id:"g.duotoneNeon",name:"Duotone Neon",category:"Mono",theme:"gaming",mono:[.3,.6,.1],contrast:.4,shadows:[.1,-.05,.25],highs:[.05,.25,.2]},{id:"g.duotoneSunset",name:"Duotone Sunset",category:"Mono",theme:"music",mono:[.3,.6,.1],contrast:.35,shadows:[.2,-.02,.12],highs:[.15,.08,-.08]}].map(({id:e,name:t,category:o,theme:u,...c})=>({id:e,name:t,category:o,theme:u,fn:e=>(function(e,t){let o=2**(t.exposure??0),u=e[0]*o,c=e[1]*o,f=e[2]*o,m=t.temp??0,d=t.tint??0;if(u=u*(1+.09*m)*(1+.03*d),c*=1-.06*d,f=f*(1-.11*m)*(1+.03*d),t.gamma&&(u=a(u)**t.gamma[0],c=a(c)**t.gamma[1],f=a(f)**t.gamma[2]),t.hue?.length||t.satAt?.length){let[e,l,o]=n([a(u),a(c),a(f)]);for(let[a,r,n]of t.hue??[])e=(e+n*i(e,a,r)+360)%360;for(let[n,o,s]of t.satAt??[])l=a(l*r(1,s,i(e,n,o)));[u,c,f]=function([e,t,a]){let r=a*t,n=r*(1-Math.abs(e/60%2-1)),i=a-r,l=Math.floor(e/60)%6,[o,s,u]=0===l?[r,n,0]:1===l?[n,r,0]:2===l?[0,r,n]:3===l?[0,n,r]:4===l?[n,0,r]:[r,0,n];return[o+i,s+i,u+i]}([e,l,o])}let h=.2126*u+.7152*c+.0722*f,p=t.sat??1,v=a(u),g=a(c),y=a(f),b=Math.max(v,g,y),w=b<=0?0:(b-Math.min(v,g,y))/b,x=1+(t.vib??0)*(1-w);if(u=h+(u-h)*p*x,c=h+(c-h)*p*x,f=h+(f-h)*p*x,t.mono){let e=t.mono,r=a((u*e[0]+c*e[1]+f*e[2])/(e[0]+e[1]+e[2]));u=r,c=r,f=r}if(t.bleach){let e=.2126*u+.7152*c+.0722*f,a=t=>e<.5?2*t*e:1-2*(1-t)*(1-e),n=a(u),i=a(c),l=a(f);u=r(u,r(e,n,.55),t.bleach),c=r(c,r(e,i,.55),t.bleach),f=r(f,r(e,l,.55),t.bleach)}if(t.cross){let e=t.cross,n=(e,t)=>l(a(e),t,.5),i=r(u,n(u,.6),e),o=r(c,1.03*n(c,.35),e),s=r(f,.12+.7*n(f,-.6),e);u=i,c=o,f=s}if(t.night){let e=t.night,a=.2126*u+.7152*c+.0722*f,n=.45*a+.1*u,i=.6*a+.12*c,l=.9*a+.25*f;u=r(u,.62*n,e),c=r(c,.62*i,e),f=r(f,.62*l,e)}if(t.shadows||t.mids||t.highs){let e=a(.2126*u+.7152*c+.0722*f),r=(1-e)**2,n=e**2,i=Math.max(0,1-r-n),l=t.shadows??[0,0,0],o=t.mids??[0,0,0],s=t.highs??[0,0,0];u=u+l[0]*r+o[0]*i+s[0]*n,c=c+l[1]*r+o[1]*i+s[1]*n,f=f+l[2]*r+o[2]*i+s[2]*n}let M=s(u,c,f,t),k=(t.skin??.6)*function(e){let[t,r,l]=n(e);return i(t,25,25)*a((r-.08)/.12)*a((.75-r)/.2)*a((l-.18)/.15)}([a(e[0]),a(e[1]),a(e[2])]);if(k>0&&!t.mono){let a=s(e[0]*o,e[1]*o,e[2]*o,t);M[0]=r(M[0],a[0],.7*k),M[1]=r(M[1],a[1],.7*k),M[2]=r(M[2],a[2],.7*k)}return M[0]=a(M[0]),M[1]=a(M[1]),M[2]=a(M[2]),M})(e,c)}));var c=e.i(963144);let f=e=>.2126*e[0]+.7152*e[1]+.0722*e[2],m=(e,t)=>{let a=f(e);return[a+(e[0]-a)*t,a+(e[1]-a)*t,a+(e[2]-a)*t]},d=(e,a)=>{let r=(0,t.clamp01)(e);return r+(r*r*(3-2*r)-r)*a},h=(e,t)=>[d(e[0],t),d(e[1],t),d(e[2],t)],p=(e,t,a=1)=>e.map(e=>t+e*(a-t)),v=(e,t)=>[e[0]*t[0],e[1]*t[1],e[2]*t[2]],g=(e,t,a,r)=>{let n=f(e),i=Math.max(0,1-2*n),l=Math.max(0,2*n-1);return[e[0]+(t[0]*i+a[0]*l)*r,e[1]+(t[1]*i+a[1]*l)*r,e[2]+(t[2]*i+a[2]*l)*r]},y=[{id:"warmPhone",name:"Warm Phone",fn:e=>m(p(v(h(e,.15),[1.05,1,.92]),.02),1.08)},{id:"clean",name:"Clean",fn:e=>m(h(e,.25),1.06)},{id:"softContrast",name:"Soft Contrast",fn:e=>m(p(h(e,.35),.04,.97),.95)},{id:"coolTech",name:"Cool Tech",fn:e=>g(m(h(v(e,[.94,1,1.08]),.3),.9),[-.05,.02,.08],[0,.02,.04],1)},{id:"film90s",name:"90s Film",fn:e=>m(p(g(v(h(e,.2),[1.06,1.02,.9]),[0,.04,.02],[.05,.02,-.03],1),.06,.95),.85)},{id:"juicy",name:"Juicy Product",fn:e=>{let t,a=f(e),r=Math.max(e[0],e[1],e[2])-Math.min(e[0],e[1],e[2]),n=e[0]>e[1]&&e[1]>e[2]?.5:1,i=m(e,1+.45*(1-r)*n);return h([(t=[a,a,a])[0]+(i[0]-t[0])*1,t[1]+(i[1]-t[1])*1,t[2]+(i[2]-t[2])*1],.2)}},{id:"bwContrast",name:"B&W Contrast",fn:e=>{let t=d(.3*e[0]+.59*e[1]+.11*e[2],.6);return[t,t,t]}},{id:"night",name:"Night",fn:e=>m(v(h(e,.2),[.78,.88,1.12]).map(e=>.85*e),.7)},{id:"pastel",name:"Pastel",fn:e=>m(p(v(e,[1.02,1,1.04]),.08,.98),.8)},{id:"tealOrange",name:"Teal & Orange",fn:e=>g(h(e,.25),[-.06,.03,.07],[.08,.02,-.07],1)},...u],b=new Map,w=new Map,x=new Map,M=new Map,k=new Map,S=new WeakMap,P=null,E=0,_=0,A=0,T=0,C=!1;function I(e){return(k.get(e)??0)>0}function D(e,t,a){e.delete(t),e.set(t,a)}function L(e,a,r=t.LUT_SIZE){if(e===r)return(0,t.cubeFromBytes)(e,a);let n=e-1,i=r-1,l=new Float32Array(r*r*r*3),o=1/255,s=0;for(let u=0;u<r;u++){let c=u/i*n,f=Math.floor(c),m=Math.min(f+1,n),d=c-f,h=f*e,p=m*e;for(let u=0;u<r;u++){let c=u/i*n,f=Math.floor(c),m=Math.min(f+1,n),v=c-f,g=(h+f)*e,y=(h+m)*e,b=(p+f)*e,w=(p+m)*e;for(let e=0;e<r;e++){let r=e/i*n,u=Math.floor(r),c=Math.min(u+1,n),f=r-u,m=(g+u)*3,h=(g+c)*3,p=(y+u)*3,x=(y+c)*3,M=(b+u)*3,k=(b+c)*3,S=(w+u)*3,P=(w+c)*3;for(let e=0;e<3;e++){let r=((a[m+e]*(1-f)+a[h+e]*f)*(1-v)+(a[p+e]*(1-f)+a[x+e]*f)*v)*(1-d)+((a[M+e]*(1-f)+a[k+e]*f)*(1-v)+(a[S+e]*(1-f)+a[P+e]*f)*v)*d;l[s++]=(0,t.clamp01)(r*o)}}}}return{size:r,data:l}}function R(e,t){for(let[a,r]of x){if(E<=e&&x.size<=t)break;!I(a)&&(x.delete(a),E-=r.bytes,T++)}}function O(e){for(let[t,a]of w){if(_<=e)break;!I(t)&&(w.delete(t),_-=a.bytes,T++)}}function F(e,t,a,r){let n=x.get(e);n&&(E-=n.bytes,x.delete(e));let i=t.data.byteLength;x.set(e,{cube:t,bytes:i,sourceSize:a,sourceDigest:r}),E+=i,R(0x1000000,32)}function N(e){k.set(e,(k.get(e)??0)+1);let t=!1;return()=>{if(t)return;t=!0;let a=(k.get(e)??0)-1;if(a>0)return void k.set(e,a);if(k.delete(e),C){for(let[e,t]of(0===k.size&&(C=!1),R(0,0),O(0),M))t&&I(t)||M.delete(e);return}(E>0x1000000||x.size>32)&&R(0x1000000,32),_>0x1000000&&O(0x1000000)}}function z(e,t){if(!e)return t();let a=P;P=e;try{return t()}finally{P=a}}function q(e,t){return S.get(e)?.get(t)}function B(){for(let[e,t]of(b.clear(),R(0,0),O(0),M))t&&I(t)||M.delete(e);C=k.size>0}function H(e,t){for(M.delete(e),M.set(e,t);M.size>64;){let e=M.keys().next().value;if(void 0===e)break;M.delete(e)}}function U(e){if("string"!=typeof e||0===e.length)return null;let a=M.get(e);if(void 0!==a){if(D(M,e,a),null===a)return null;P?.pin(a);let r=x.get(a);if(r)return D(x,a,r),a;let n=(0,t.decodeCubeBytes)(e);if(!n)return M.delete(e),null;let i=a.startsWith("lut:custom:")?a.slice(11).split("~")[0]:"";return F(a,L(n.size,n.bytes),n.size,i),a}let r=(0,t.decodeCubeBytes)(e);if(!r)return H(e,null),null;A++;let n=(0,t.digestCubeBytes)(r.size,r.bytes,"srgb"),i=`lut:custom:${n}`,l=i,o=1;for(;x.has(l)&&!function(e,t,a,r){if(e.sourceSize!==t||e.sourceDigest!==r)return!1;if(t===e.cube.size&&e.cube.data.length===a.length){for(let t=0;t<a.length;t++)if(Math.round(255*e.cube.data[t])!==a[t])return!1}return!0}(x.get(l),r.size,r.bytes,n);)l=`${i}~${o++}`;P?.pin(l);let s=x.get(l);return s?D(x,l,s):F(l,L(r.size,r.bytes),r.size,n),H(e,l),l}function W(e){if(e.startsWith("lut:look:"))return function(e){let a=b.get(e);if(a)return a;let r=y.find(t=>t.id===e);if(!r)return null;let n=(0,t.buildCube)((e,t,a)=>r.fn([e,t,a]));return b.set(e,n),n}(e.slice(9));if(e.startsWith("lut:custom:")){let t=x.get(e);return t?(D(x,e,t),t.cube):null}return null}function G(e){e.startsWith("lut:")&&P?.pin(e);let a=w.get(e);if(a)return D(w,e,a),a.strip;let r=W(e);if(!r)return null;let n=(0,t.cubeToStrip)(r),i={width:r.size*r.size,height:r.size,pixels:n},l=n.byteLength;return w.set(e,{strip:i,bytes:l}),_+=l,O(0x1000000),i}(0,c.onMemoryPressure)(()=>{B()}),e.s(["LOOKS",0,y,"attachCustomLutPayload",0,function(e,t,a){if(!t||!a)return;let r=S.get(e);r||(r=new Map,S.set(e,r)),r.set(t,a)},"copyAttachedCustomLutPayloads",0,function(e,t){let a=S.get(e);if(!a||0===a.size)return;let r=S.get(t);for(let[e,n]of(r||(r=new Map,S.set(t,r)),a))r.set(e,n)},"createLutLease",0,function(){let e=new Map,t=!1;return{pin(a){t||!a||e.has(a)||e.set(a,N(a))},release(){if(t)return;t=!0;let a=[...e.values()];for(let t of(e.clear(),a))t()},get size(){return e.size},get ids(){return new Set(e.keys())}}},"customLutTextureId",0,U,"getAttachedCustomLutPayload",0,q,"getCubeForTextureId",0,W,"getLutStrip",0,G,"hashString",0,function(e){return(0,t.hashStringFull)(e)},"lookTextureId",0,function(e){let t=`lut:look:${e}`;return P?.pin(t),t},"pinPassLuts",0,function(e,t=P){if(t){for(let a of e)if(a.textures){for(let e of a.textures)if("string"==typeof e&&e.startsWith("lut:")&&(t.pin(e),e.startsWith("lut:custom:")&&!x.has(e))){let r=q(a,e);r&&z(t,()=>{U(r)})}}}},"rehydrateLutStrip",0,function(e,t){let a=G(e);if(a)return a;if(!e.startsWith("lut:custom:")||!t)return null;P?.pin(e);let r=N(e);try{let a=U(t);if(a!==e)return null;return G(a)}finally{r()}},"releaseUnpinnedCustomLuts",0,B,"runWithLutLease",0,z],724978)},971110,e=>{"use strict";let t="gaussian-blur";function a({sigmaX:e,sigmaY:r}){let n=Math.max(e,r);if(n<.001)return[];let i=Math.min(8,Math.max(1,Math.ceil(n*n/1600))),l=e/Math.sqrt(i),o=r/Math.sqrt(i),s=Math.max(1,l/10),u=Math.max(1,o/10),c=[];for(let e=0;e<i;e++)c.push({shader:t,uniforms:{u_sigma:l,u_step:s,u_direction:[1,0]}}),c.push({shader:t,uniforms:{u_sigma:o,u_step:u,u_direction:[0,1]}});return c}function r({intensity:e,resolution:t,reference:a}){return e/5*(t/a)}function n(e){let t=e.intensity,a="number"==typeof t?t:Number.parseFloat(String(t));return Number.isFinite(a)?Math.min(100,Math.max(0,a)):15}e.s(["blurEffectDefinition",0,{type:"blur",name:"Blur",category:"Style",keywords:["blur","soft","defocus"],params:[{key:"intensity",label:"Intensity",type:"number",default:15,min:0,max:100,step:1}],renderer:{passes:[{shader:t,uniforms:({effectParams:e,width:t})=>({u_sigma:Math.max(r({intensity:n(e),resolution:t,reference:1920}),.001),u_step:1,u_direction:[1,0]})},{shader:t,uniforms:({effectParams:e,height:t})=>({u_sigma:Math.max(r({intensity:n(e),resolution:t,reference:1080}),.001),u_step:1,u_direction:[0,1]})}],buildPasses:({effectParams:e,width:t,height:i})=>{let l=n(e);return a({sigmaX:r({intensity:l,resolution:t,reference:1920}),sigmaY:r({intensity:l,resolution:i,reference:1080})})}}},"buildGaussianBlurPasses",0,a,"intensityToSigma",0,r])},901364,e=>{"use strict";let t=new Map;e.s(["defineShaderSource",0,function({id:e,wgsl:a}){t.get(e)!==a&&t.set(e,a)},"getShaderSource",0,function(e){return t.get(e)}])},419549,e=>{"use strict";var t=e.i(901364);let a={time:0,duration:0,progress:0,frame:0};e.s(["bool",0,function(e,t){let a=e[t];return+(!0===a||"true"===a)},"defineShaderEffect",0,function({type:e,name:r,keywords:n,category:i,params:l,shader:o,wgsl:s,pack:u,hidden:c,textures:f,thumbnailParams:m}){let d=o??e;return(0,t.defineShaderSource)({id:d,wgsl:s}),{type:e,name:r,keywords:n,category:i,params:l,hidden:c,thumbnailParams:m,shaders:[{id:d,wgsl:s}],renderer:{passes:[],buildPasses:e=>{let t={...e,t:e.time??a,p:e.effectParams},r={shader:d,uniforms:{u_time:t.t.time,u_progress:t.t.progress,u_frame:t.t.frame,u_params:u(t).slice(0,32)}},n=f?.(t);return n&&n.length>0&&(r.textures=n),[r]}}}},"num",0,function(e,t,a=0){let r=e[t],n="number"==typeof r?r:Number.parseFloat(String(r));return Number.isFinite(n)?n:a},"numberParam",0,function(e,t,a,r,n,i,l={}){return{key:e,label:t,type:"number",default:a,min:r,max:n,step:i,keyframable:!0,...l}},"rgb",0,function(e,t,a){let r=e[t];if("string"!=typeof r)return a;let n=/^#?([0-9a-f]{6})/i.exec(r.trim());if(!n)return a;let i=Number.parseInt(n[1],16);return[(i>>16&255)/255,(i>>8&255)/255,(255&i)/255]}])},566290,e=>e.a(async(t,a)=>{try{var r=e.i(804427),n=e.i(724978),i=e.i(68207),l=e.i(901364),o=e.i(419549),s=t([r]);[r]=s.then?(await s)():s;let p="studio.color",v={adjustment:"adjustmentEnabled",filter:"filterEnabled"};function u(e,t){return!1!==e[v[t]]}let g=`
fn effect(uv: vec2f) -> vec4f {
    let src_c = src(uv);
    var c = src_c.rgb;
    let exposure = P0().x;
    let contrast = P0().y;
    let saturation = P0().z;
    let vibrance = P0().w;
    let temperature = P1().x;
    let tint = P1().y;
    let highlights = P1().z;
    let shadows = P1().w;
    let whites = P2().x;
    let blacks = P2().y;
    // exposure + white balance in linear light
    var lin = pow(max(c, vec3f(0.0)), vec3f(2.2));
    lin = lin * exp2(exposure);
    lin = lin * vec3f(1.0 + temperature * 0.3, 1.0 - tint * 0.25, 1.0 - temperature * 0.3);
    c = pow(max(lin, vec3f(0.0)), vec3f(1.0 / 2.2));
    // highlights / shadows, then whites / blacks (the far ends only)
    let y0 = luma(clamp(c, vec3f(0.0), vec3f(1.0)));
    c = c + vec3f(shadows * 0.35 * (1.0 - y0) * (1.0 - y0));
    c = c + vec3f(highlights * 0.35 * y0 * y0);
    c = c + vec3f(whites * 0.3 * y0 * y0 * y0);
    c = c + vec3f(blacks * 0.3 * (1.0 - y0) * (1.0 - y0) * (1.0 - y0));
    // contrast around mid grey
    c = (c - vec3f(0.5)) * contrast + vec3f(0.5);
    // saturation + vibrance
    let y = luma(c);
    c = mix(vec3f(y), c, saturation);
    let mx = max(c.r, max(c.g, c.b));
    let mn = min(c.r, min(c.g, c.b));
    c = mix(vec3f(y), c, 1.0 + vibrance * (1.0 - clamp(mx - mn, 0.0, 1.0)));
    return vec4f(clamp(c, vec3f(0.0), vec3f(1.0)), src_c.a);
}`,y=`
fn curve5(x: f32, ys: array<f32, 5>) -> f32 {
    var y = ys;
    let t = clamp(x, 0.0, 1.0) * 4.0;
    let i = min(i32(floor(t)), 3);
    let f = t - f32(i);
    let p1 = y[i];
    let p2 = y[i + 1];
    let p0 = select(y[max(i - 1, 0)], 2.0 * p1 - p2, i == 0);
    let p3 = select(y[min(i + 2, 4)], 2.0 * p2 - p1, i == 3);
    let f2 = f * f;
    let f3 = f2 * f;
    let v = 0.5 * (2.0 * p1 + (p2 - p0) * f + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * f2 + (3.0 * p1 - p0 - 3.0 * p2 + p3) * f3);
    return clamp(v, 0.0, 1.0);
}
fn effect(uv: vec2f) -> vec4f {
    let s = src(uv);
    let m = array<f32, 5>(P0().x, P0().y, P0().z, P0().w, P4().x);
    let r = array<f32, 5>(P1().x, P1().y, P1().z, P1().w, P4().y);
    let g = array<f32, 5>(P2().x, P2().y, P2().z, P2().w, P4().z);
    let b = array<f32, 5>(P3().x, P3().y, P3().z, P3().w, P4().w);
    var c = clamp(s.rgb, vec3f(0.0), vec3f(1.0));
    c = vec3f(curve5(c.r, m), curve5(c.g, m), curve5(c.b, m));
    c = vec3f(curve5(c.r, r), curve5(c.g, g), curve5(c.b, b));
    return vec4f(c, s.a);
}`,b=`
fn rgb2hsv(c: vec3f) -> vec3f {
    let k = vec4f(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
    let p = mix(vec4f(c.bg, k.wz), vec4f(c.gb, k.xy), step(c.b, c.g));
    let q = mix(vec4f(p.xyw, c.r), vec4f(c.r, p.yzx), step(p.x, c.r));
    let d = q.x - min(q.w, q.y);
    let e = 1.0e-10;
    return vec3f(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}
fn hsv2rgb(c: vec3f) -> vec3f {
    let p = abs(fract(vec3f(c.x) + vec3f(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - vec3f(3.0));
    return c.z * mix(vec3f(1.0), clamp(p - vec3f(1.0), vec3f(0.0), vec3f(1.0)), c.y);
}
fn effect(uv: vec2f) -> vec4f {
    let s = src(uv);
    let c = clamp(s.rgb, vec3f(0.0), vec3f(1.0));
    let hsv = rgb2hsv(c);
    var hs = array<f32, 8>(P0().x, P0().y, P0().z, P0().w, P1().x, P1().y, P1().z, P1().w);
    var ss = array<f32, 8>(P2().x, P2().y, P2().z, P2().w, P3().x, P3().y, P3().z, P3().w);
    var ls = array<f32, 8>(P4().x, P4().y, P4().z, P4().w, P5().x, P5().y, P5().z, P5().w);
    var centers = array<f32, 8>(0.0, 30.0, 60.0, 120.0, 180.0, 230.0, 275.0, 320.0);
    var dh = 0.0;
    var ds = 0.0;
    var dl = 0.0;
    for (var i = 0; i < 8; i++) {
        let d = abs(fract(hsv.x - centers[i] / 360.0 + 0.5) - 0.5) * 360.0;
        let w = max(0.0, 1.0 - d / 45.0);
        dh = dh + hs[i] * w;
        ds = ds + ss[i] * w;
        dl = dl + ls[i] * w;
    }
    let chroma = smoothstep(0.0, 0.25, hsv.y);
    let h = fract(hsv.x + dh * chroma * 30.0 / 360.0);
    let sat = clamp(hsv.y * (1.0 + ds * chroma), 0.0, 1.0);
    var rgb = hsv2rgb(vec3f(h, sat, hsv.z));
    rgb = rgb * (1.0 + dl * 0.5 * chroma);
    return vec4f(clamp(rgb, vec3f(0.0), vec3f(1.0)), s.a);
}`,w=`
fn wheel(v: vec2f) -> vec3f {
    // atan2(0, 0) is NaN on some GPUs: a centred wheel is no tint
    if (length(v) < 0.00001) { return vec3f(0.0); }
    let a = atan2(v.y, v.x);
    // twice Kadr's push: a wheel pulled to its edge is a clear grade, not a hint
    let r = min(1.0, length(v)) * 0.5;
    return vec3f(cos(a), cos(a - 2.094), cos(a + 2.094)) * r;
}
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let st = wheel(P0().xy);
    let mt = wheel(P1().xy);
    let ht = wheel(P2().xy);
    let sl = P0().z;
    let ml = P1().z;
    let hl = P2().z;
    let y = luma(c.rgb);
    let ws = max(0.0, 1.0 - y * 2.0);
    let wh = max(0.0, y * 2.0 - 1.0);
    let wm = 1.0 - ws - wh;
    var v = c.rgb + (st + vec3f(sl)) * ws + (ht + vec3f(hl)) * wh;
    let gamma = exp2(-(mt + vec3f(ml)) * 2.0);
    v = v + (pow(max(v, vec3f(0.0)), gamma) - v) * wm;
    return vec4f(clamp(v, vec3f(0.0), vec3f(1.0)), c.a);
}`,x=`
fn lut_sample(c: vec3f) -> vec3f {
    let size = P0().z;
    let cc = clamp(c, vec3f(0.0), vec3f(1.0)) * (size - 1.0);
    let b0 = floor(cc.b);
    let b1 = min(b0 + 1.0, size - 1.0);
    let fb = cc.b - b0;
    let w = size * size;
    let y = (cc.g + 0.5) / size;
    let s0 = aux0(vec2f((b0 * size + cc.r + 0.5) / w, y)).rgb;
    let s1 = aux0(vec2f((b1 * size + cc.r + 0.5) / w, y)).rgb;
    return mix(s0, s1, fb);
}
fn effect(uv: vec2f) -> vec4f {
    let src_c = src(uv);
    var c = clamp(src_c.rgb, vec3f(0.0), vec3f(1.0));
    if (P0().w > 0.5) {
        c = mix(c, lut_sample(c), P0().y);
    }
    let vig = P0().x;
    let a = aspect();
    let p = (uv - vec2f(0.5)) * vec2f(min(a, 1.0), min(1.0 / a, 1.0)) * 2.0;
    let k = smoothstep(0.35, 1.05, length(p) / 1.41421 * 1.25);
    c = c * (1.0 - vig * k);
    return vec4f(clamp(c, vec3f(0.0), vec3f(1.0)), src_c.a);
}`,M=[{id:p,wgsl:g},{id:`${p}.curves`,wgsl:y},{id:`${p}.hsl`,wgsl:b},{id:`${p}.wheels`,wgsl:w},{id:`${p}.look`,wgsl:x}];for(let e of M)(0,l.defineShaderSource)(e);let k=[{value:"none",label:"None"},...n.LOOKS.map(e=>({value:e.id,label:e.name})),{value:"custom",label:"Imported LUT"}];function c(e){return!!(e&&"string"==typeof e.look)}function f(e){if(!u(e,"filter"))return null;let t="string"==typeof e.look?e.look:"none";return"none"===t?null:"custom"===t?"string"==typeof e.lutData&&e.lutData?(0,n.customLutTextureId)(e.lutData):null:(0,n.lookTextureId)(t)}let S=["m","r","g","b"],P=[0,25,50,75,100],E=(e,t)=>`curve${e.toUpperCase()}${t}`,_=[{id:"red",label:"Red",swatch:"#ef4444"},{id:"orange",label:"Orange",swatch:"#f97316"},{id:"yellow",label:"Yellow",swatch:"#eab308"},{id:"green",label:"Green",swatch:"#22c55e"},{id:"aqua",label:"Aqua",swatch:"#06b6d4"},{id:"blue",label:"Blue",swatch:"#3b82f6"},{id:"purple",label:"Purple",swatch:"#e8a33d"},{id:"magenta",label:"Magenta",swatch:"#d946ef"}],A=(e,t)=>`hsl${e.toUpperCase()}_${t}`,T=[{id:"lift",label:"Shadows"},{id:"gamma",label:"Midtones"},{id:"gain",label:"Highlights"}],C=(e,t)=>`wheel${e[0].toUpperCase()}${e.slice(1)}${"level"===t?"Level":t.toUpperCase()}`,I=[(0,o.numberParam)("exposure","Exposure",0,-3,3,.05),(0,o.numberParam)("contrast","Contrast",0,-100,100,1),(0,o.numberParam)("highlights","Highlights",0,-100,100,1),(0,o.numberParam)("shadows","Shadows",0,-100,100,1),(0,o.numberParam)("whites","Whites",0,-100,100,1),(0,o.numberParam)("blacks","Blacks",0,-100,100,1),(0,o.numberParam)("temperature","Temperature",0,-100,100,1),(0,o.numberParam)("tint","Tint",0,-100,100,1),(0,o.numberParam)("saturation","Saturation",0,-100,100,1),(0,o.numberParam)("vibrance","Vibrance",0,-100,100,1),...S.flatMap(e=>P.map((t,a)=>(0,o.numberParam)(E(e,a),`Curve ${e} ${t}`,t,0,100,1))),...["h","s","l"].flatMap(e=>_.map(t=>(0,o.numberParam)(A(e,t.id),`${t.label} ${e}`,0,-100,100,1))),...T.flatMap(e=>[(0,o.numberParam)(C(e.id,"x"),`${e.label} x`,0,-1,1,.01),(0,o.numberParam)(C(e.id,"y"),`${e.label} y`,0,-1,1,.01),(0,o.numberParam)(C(e.id,"level"),`${e.label} level`,0,-100,100,1)]),{key:"look",label:"Look",type:"select",default:"none",options:k},(0,o.numberParam)("lookIntensity","Look intensity",100,0,100,1),(0,o.numberParam)("vignette","Vignette",0,0,100,1)],D={basic:["exposure","contrast","highlights","shadows","whites","blacks"],balance:["temperature","tint"],saturation:["saturation","vibrance"],curves:S.flatMap(e=>P.map((t,a)=>E(e,a))),hsl:["h","s","l"].flatMap(e=>_.map(t=>A(e,t.id))),wheels:T.flatMap(e=>[C(e.id,"x"),C(e.id,"y"),C(e.id,"level")]),look:["look","lookIntensity","vignette","lutData","lutName"]},L=Object.fromEntries(I.map(e=>[e.key,e.default]));function m(e,t){return D[e].every(e=>{if("lutData"===e||"lutName"===e||"lookIntensity"===e)return!0;let a=L[e],r=t[e]??a;return"number"==typeof a?1e-6>Math.abs((0,o.num)(t,e,a)-a):r===a})}function d(e,t){return(0,r.hasEffectParamAnimation)({animations:t?.animations,effectId:t?.effectId,paramKeys:D[e]})}let R=Object.values(D).flat();function h(e,t){let a={...t};for(let t of D[e])t in L?a[t]=L[t]:delete a[t];return a}e.s(["ALL_COLOR_PARAM_KEYS",0,R,"COLOR_COMPONENT_ENABLED_PARAM",0,v,"COLOR_EFFECT_TYPE",0,p,"COLOR_GROUP_KEYS",0,D,"CURVE_CHANNELS",0,S,"CURVE_X",0,P,"HSL_RANGES",0,_,"WHEELS",0,T,"buildLookDragParams",0,function(e){if("none"===e.kind)return{look:"none"};if("builtin"===e.kind)return{look:e.lookId,...void 0!==e.lookIntensity?{lookIntensity:e.lookIntensity}:{}};let t=(0,n.customLutTextureId)(e.lutData);return t?{look:"custom",lutData:e.lutData,lutName:e.lutName||"Imported LUT",lutDigest:t,...void 0!==e.lookIntensity?{lookIntensity:e.lookIntensity}:{}}:null},"colorComponentEnabled",0,u,"colorEffect",0,{type:p,name:"Color",keywords:["color","adjust","lut","look","curves","hsl","wheels","цвет"],category:"Color",hidden:!0,params:I,shaders:M,validateResources:function(e){if(!u(e,"filter"))return[];let t="string"==typeof e.look?e.look:"none";if("custom"!==t)return[];let a="string"==typeof e.lutName&&e.lutName.trim()?` \xab${e.lutName.trim()}\xbb`:"";return"string"!=typeof e.lutData||0===e.lutData.trim().length?[{resource:"custom-lut",reason:"missing-lut-data",message:`Custom LUT${a} in Color is missing its LUT data. Re-import the .cube file or set Look to None.`}]:null===(0,n.customLutTextureId)(e.lutData)?[{resource:"custom-lut",reason:"corrupt-lut-data",message:`Custom LUT${a} in Color has damaged or invalid LUT data. Re-import the .cube file or set Look to None.`}]:[]},renderer:{passes:[],buildPasses:function(e){let t=e.effectParams,a=u(t,"adjustment"),r=(e,t,a)=>({shader:e,uniforms:{u_time:0,u_progress:0,u_frame:0,u_params:t.slice(0,32)},...a&&a.length>0?{textures:a}:{}}),l=[(0,o.num)(t,"exposure",0),1+(0,o.num)(t,"contrast",0)/100,1+(0,o.num)(t,"saturation",0)/100,(0,o.num)(t,"vibrance",0)/100,(0,o.num)(t,"temperature",0)/100,(0,o.num)(t,"tint",0)/100,(0,o.num)(t,"highlights",0)/100,(0,o.num)(t,"shadows",0)/100,(0,o.num)(t,"whites",0)/100,(0,o.num)(t,"blacks",0)/100],s=[];if(a&&l.some((e,t)=>e!==+(1===t||2===t))&&s.push(r(p,l)),a&&!m("curves",t)){let e=(e,a)=>(0,o.num)(t,E(e,a),P[a])/100;s.push(r(`${p}.curves`,[...[0,1,2,3].map(t=>e("m",t)),...[0,1,2,3].map(t=>e("r",t)),...[0,1,2,3].map(t=>e("g",t)),...[0,1,2,3].map(t=>e("b",t)),e("m",4),e("r",4),e("g",4),e("b",4)]))}if(a&&!m("hsl",t)){let e=e=>_.map(a=>(0,o.num)(t,A(e,a.id),0)/100);s.push(r(`${p}.hsl`,[...e("h"),...e("s"),...e("l")]))}a&&!m("wheels",t)&&s.push(r(`${p}.wheels`,T.flatMap(e=>[(0,o.num)(t,C(e.id,"x"),0),(0,o.num)(t,C(e.id,"y"),0),(0,o.num)(t,C(e.id,"level"),0)/200,0])));let c=f(t),d=a?(0,o.num)(t,"vignette",0)/100:0;if(c||d>0){let e=r(`${p}.look`,[d,(0,o.num)(t,"lookIntensity",100)/100,i.LUT_SIZE,+!!c],c?[c]:void 0);c&&"custom"===t.look&&"string"==typeof t.lutData&&t.lutData.length>0&&(0,n.attachCustomLutPayload)(e,c,t.lutData),s.push(e)}return s},staticPasses:!0}},"colorLutTextureId",0,f,"curveKey",0,E,"hslKey",0,A,"isColorGroupAnimated",0,d,"isColorGroupDirty",0,function(e,t,a){return!m(e,t)||d(e,a)},"isColorGroupNeutral",0,m,"isLookPatch",0,c,"replaceLookParams",0,function({existingParams:e,enclosingEnabled:t,selection:a}){let r={...e};if(delete r.lutDigest,"none"===a.kind)return r.look="none",{params:r,enclosingEnabled:t};let n=t&&u(e,"adjustment");return!1===r[v.filter]&&(r[v.filter]=!0),n||(r[v.adjustment]=!1),"builtin"===a.kind?r.look=a.lookId:(r.look="custom",r.lutData=a.lutData,r.lutName=a.lutName),void 0!==a.lookIntensity&&(r.lookIntensity=a.lookIntensity),{params:r,enclosingEnabled:!0}},"resetAllColorParams",0,function(e){let t={...e};for(let e of Object.keys(D))t=h(e,t);return t},"resetColorGroup",0,h,"resolveLookSelection",0,function(e,t){if(!c(e))return null;let a=e.look,r="number"==typeof e.lookIntensity&&Number.isFinite(e.lookIntensity)?e.lookIntensity:void 0;if("none"===a)return{kind:"none"};if("custom"===a){let a="string"==typeof e.lutData?e.lutData:"";if(!a)return null;let i=t?.strictCustomDecode??!0,l=(0,n.customLutTextureId)(a);if(i&&!l||"string"==typeof e.lutDigest&&e.lutDigest.length>0&&e.lutDigest!==l)return null;let o="string"==typeof e.lutName&&e.lutName.trim().length>0?e.lutName:"Imported LUT";return{kind:"custom",lutData:a,lutName:o,lutDigest:l??"",...void 0!==r?{lookIntensity:r}:{}}}return a?{kind:"builtin",lookId:a,...void 0!==r?{lookIntensity:r}:{}}:null},"wheelKey",0,C]),a()}catch(e){a(e)}},!1),681390,e=>{"use strict";var t=e.i(419549);let a="Camera",r="Light",n="Style",i="Retro",l=`
fn effect(uv: vec2f) -> vec4f {
    let amount = P0().x;
    let attack = max(P0().y, 0.001);
    let blur = P0().z;
    let k = ease_out_cubic(fx.time / attack);
    let s = 1.0 + amount * k;
    let c = vec2f(P1().x, P1().y);
    // short zoom blur while the punch is moving
    let smear = blur * amount * (1.0 - clamp(fx.time / attack, 0.0, 1.0));
    var acc = vec4f(0.0);
    for (var i = 0; i < 8; i++) {
        let f = f32(i) / 7.0;
        acc += src_bounded(zoom_uv(uv, c, s * (1.0 - smear * f * 0.5)));
    }
    return acc / 8.0;
}`,o=(0,t.defineShaderEffect)({type:"studio.zoomPunch",name:"Zoom Punch",keywords:["zoom","punch","наезд","зум","пунч"],category:a,params:[(0,t.numberParam)("amount","Amount, %",15,0,60,1),(0,t.numberParam)("attack","Speed, s",.12,.02,1,.01),(0,t.numberParam)("blur","Motion blur",.6,0,1,.05),(0,t.numberParam)("centerX","Center X",50,0,100,1),(0,t.numberParam)("centerY","Center Y",45,0,100,1)],wgsl:l,pack:({p:e})=>[(0,t.num)(e,"amount",15)/100,(0,t.num)(e,"attack",.12),(0,t.num)(e,"blur",.6),0,(0,t.num)(e,"centerX",50)/100,(0,t.num)(e,"centerY",45)/100],thumbnailParams:{attack:.5}}),s=`
fn effect(uv: vec2f) -> vec4f {
    let amount = P0().x;
    let zoom_out = P0().y;
    let drift = P0().z;
    let e = ease_in_out_sine(fx.progress);
    let k = select(e, 1.0 - e, zoom_out > 0.5);
    let s = 1.0 + amount * k;
    let c = vec2f(0.5 + drift * (e - 0.5), 0.5);
    return src_bounded(zoom_uv(uv, c, s));
}`,u=(0,t.defineShaderEffect)({type:"studio.kenBurns",name:"Slow Push-In",keywords:["ken burns","push","наезд","дыхание"],category:a,params:[(0,t.numberParam)("amount","Amount, %",8,0,40,1),{key:"zoomOut",label:"Zoom out",type:"boolean",default:!1},(0,t.numberParam)("drift","Drift, %",2,-10,10,.5)],wgsl:s,pack:({p:e})=>[(0,t.num)(e,"amount",8)/100,(0,t.bool)(e,"zoomOut"),(0,t.num)(e,"drift",2)/100]}),c=`
fn effect(uv: vec2f) -> vec4f {
    let amp = P0().x;
    let freq = P0().y;
    let rot_deg = P0().z;
    let decay = P0().w;
    let seed = P1().x;
    let t = fx.time;
    let env = select(1.0, exp(-t / max(decay, 0.001)), decay > 0.0);
    let x = t * freq + seed;
    let off = vec2f(
        vnoise(x) * 0.7 + vnoise(x * 2.13 + 11.0) * 0.3,
        vnoise(x + 37.0) * 0.7 + vnoise(x * 1.91 + 53.0) * 0.3
    ) * amp * env;
    let rot = (vnoise(x + 71.0) * rot_deg * env) * 0.0174533;
    let zoom = 1.0 + amp * 2.2 + abs(rot_deg) * 0.006;
    let a = aspect();
    var p = (uv - vec2f(0.5)) * vec2f(a, 1.0);
    p = rotate2(p, -rot) / zoom;
    let suv = p / vec2f(a, 1.0) + vec2f(0.5) - off * vec2f(1.0, a);
    return src_bounded(suv);
}`,f=(0,t.defineShaderEffect)({type:"studio.shake",name:"Shake",keywords:["shake","impact","тряска","удар"],category:a,params:[(0,t.numberParam)("amplitude","Amount, %",2.5,0,10,.1),(0,t.numberParam)("frequency","Frequency, Hz",12,.2,30,.1),(0,t.numberParam)("rotation","Rotation, °",1.5,0,10,.1),(0,t.numberParam)("decay","Decay, s",.35,0,5,.05),(0,t.numberParam)("seed","Seed",0,0,99,1)],wgsl:c,pack:({p:e})=>[(0,t.num)(e,"amplitude",2.5)/100,(0,t.num)(e,"frequency",12),(0,t.num)(e,"rotation",1.5),(0,t.num)(e,"decay",.35),17.31*(0,t.num)(e,"seed",0)]}),m=(0,t.defineShaderEffect)({type:"studio.handheld",name:"Handheld",keywords:["handheld","drift","телефон","рука"],category:a,shader:"studio.shake",params:[(0,t.numberParam)("amplitude","Amount, %",.6,0,3,.05),(0,t.numberParam)("frequency","Frequency, Hz",.9,.1,5,.05),(0,t.numberParam)("rotation","Rotation, °",.3,0,3,.05),(0,t.numberParam)("seed","Seed",0,0,99,1)],wgsl:c,pack:({p:e})=>[(0,t.num)(e,"amplitude",.6)/100,(0,t.num)(e,"frequency",.9),(0,t.num)(e,"rotation",.3),0,17.31*(0,t.num)(e,"seed",0)+5]}),d=`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let strength = P0().x;
    let len = max(P0().y, 0.04);
    let period = P0().z;
    let col = P1().xyz;
    var t = fx.time;
    if (period > 0.0) { t = t - floor(t / period) * period; }
    let attack = 1.0 / 30.0;
    let up = clamp(t / attack, 0.0, 1.0);
    let down = 1.0 - clamp((t - attack) / len, 0.0, 1.0);
    let e = up * down * down * strength;
    return vec4f(mix(c.rgb, col, e), c.a);
}`,h=(0,t.defineShaderEffect)({type:"studio.flash",name:"Flash",keywords:["flash","вспышка","белый"],category:r,params:[(0,t.numberParam)("strength","Amount",.9,0,1,.05),(0,t.numberParam)("length","Length, s",.2,.04,1.5,.01),(0,t.numberParam)("rate","Repeats per second",0,0,3,.5),{key:"color",label:"Color",type:"color",default:"#ffffff"}],wgsl:d,pack:({p:e})=>{let a=Math.min(3,Math.max(0,(0,t.num)(e,"rate",0)));return[(0,t.num)(e,"strength",.9),(0,t.num)(e,"length",.2),a>0?1/a:0,0,...(0,t.rgb)(e,"color",[1,1,1])]}}),p=`
fn effect(uv: vec2f) -> vec4f {
    let decay = P0().y;
    let env = select(1.0, exp(-fx.time / max(decay, 0.001)), decay > 0.0);
    let amount = P0().x * env;
    let c = vec2f(P0().z, P0().w);
    var acc = vec4f(0.0);
    for (var i = 0; i < 24; i++) {
        let f = f32(i) / 23.0;
        acc += src_bounded(c + (uv - c) * (1.0 - amount * f));
    }
    return acc / 24.0;
}`,v=(0,t.defineShaderEffect)({type:"studio.zoomBlur",name:"Zoom Blur",keywords:["zoom blur","radial","рывок","зум"],category:a,params:[(0,t.numberParam)("amount","Amount",.25,0,.8,.01),(0,t.numberParam)("decay","Decay, s",0,0,3,.05),(0,t.numberParam)("centerX","Center X",50,0,100,1),(0,t.numberParam)("centerY","Center Y",50,0,100,1)],wgsl:p,pack:({p:e})=>[(0,t.num)(e,"amount",.25),(0,t.num)(e,"decay",0),(0,t.num)(e,"centerX",50)/100,(0,t.num)(e,"centerY",50)/100]}),g=`
fn effect(uv: vec2f) -> vec4f {
    let pulse = P0().z;
    var env = 1.0;
    if (pulse > 0.0) {
        let ph = fx.time * pulse;
        env = exp(-(ph - floor(ph)) * 5.0);
    }
    let amount = P0().x * env;
    let radial = P0().y;
    let dir = select(vec2f(1.0, 0.0), (uv - vec2f(0.5)) * 2.0, radial > 0.5);
    let d = dir * amount * vec2f(1.0, aspect());
    let r = src_bounded(uv + d);
    let g = src(uv);
    let b = src_bounded(uv - d);
    return vec4f(r.r, g.g, b.b, max(g.a, max(r.a, b.a)));
}`,y=(0,t.defineShaderEffect)({type:"studio.rgbSplit",name:"RGB Split",keywords:["rgb","chromatic","aberration","хроматическая"],category:n,params:[(0,t.numberParam)("amount","Amount, %",.8,0,5,.05),{key:"radial",label:"Radial",type:"boolean",default:!1},(0,t.numberParam)("pulse","Pulses per second",0,0,3,.25)],wgsl:g,pack:({p:e})=>[(0,t.num)(e,"amount",.8)/100,(0,t.bool)(e,"radial"),(0,t.num)(e,"pulse",0)]}),b=`
fn effect(uv: vec2f) -> vec4f {
    let intensity = P0().x;
    let freq = P0().y;
    let split = P0().z;
    let fr = floor(fx.frame / 2.0);
    let gate = step(hash11(fr * 1.37 + 0.5), freq * 0.7);
    let amt = intensity * gate;
    var u = uv;
    for (var i = 0; i < 6; i++) {
        let bi = f32(i);
        let y0 = hash11(fr * 7.13 + bi * 13.31);
        let h = 0.015 + 0.07 * hash11(fr * 3.37 + bi * 5.11);
        let inside = step(y0, uv.y) * step(uv.y, y0 + h);
        u.x = u.x + (hash11(fr * 9.71 + bi * 2.93) - 0.5) * 0.3 * amt * inside;
    }
    let d = vec2f(split * amt, 0.0);
    let r = src_bounded(u + d);
    let g = src_bounded(u);
    let b = src_bounded(u - d);
    var c = vec4f(r.r, g.g, b.b, max(g.a, max(r.a, b.a)));
    let line = step(0.5, fract(uv.y * fx.resolution.y / 3.0));
    c = vec4f(c.rgb * (1.0 - 0.18 * amt * line), c.a);
    return c;
}`,w=(0,t.defineShaderEffect)({type:"studio.glitch",name:"Glitch",keywords:["glitch","глитч","сбой","digital"],category:n,params:[(0,t.numberParam)("intensity","Amount",.6,0,1,.05),(0,t.numberParam)("frequency","Frequency",.5,0,1,.05),(0,t.numberParam)("split","Color split, %",.8,0,4,.05)],wgsl:b,pack:({p:e})=>[(0,t.num)(e,"intensity",.6),(0,t.num)(e,"frequency",.5),(0,t.num)(e,"split",.8)/100]}),x=`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let amount = P0().x;
    let size = max(P0().y, 0.5);
    let cell = floor(uv * fx.resolution / size);
    let n = hash12(cell + vec2f(fx.frame * 17.13, fx.frame * 31.71)) - 0.5;
    let y = luma(c.rgb);
    let w = 1.0 - abs(y * 2.0 - 1.0) * 0.6;
    let g = n * amount * 0.45 * w;
    return vec4f(clamp(c.rgb + vec3f(g), vec3f(0.0), vec3f(1.0)), c.a);
}`,M=(0,t.defineShaderEffect)({type:"studio.grain",name:"Film Grain",keywords:["grain","film","зерно","плёнка","шум"],category:i,params:[(0,t.numberParam)("amount","Amount",.25,0,1,.01),(0,t.numberParam)("size","Size, px",1.5,.5,4,.1)],wgsl:x,pack:({p:e,height:a})=>[(0,t.num)(e,"amount",.25),(0,t.num)(e,"size",1.5)*Math.max(1,a/1920)]}),k=`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let intensity = P0().x;
    let radius = P0().y;
    let softness = max(P0().z, 0.01);
    let a = aspect();
    let p = (uv - vec2f(0.5)) * vec2f(min(a, 1.0), min(1.0 / a, 1.0)) * 2.0;
    let d = length(p) / 1.41421;
    let k = smoothstep(radius - softness, radius, d * 1.25);
    return vec4f(c.rgb * (1.0 - intensity * k), c.a);
}`,S=(0,t.defineShaderEffect)({type:"studio.vignette",name:"Vignette",keywords:["vignette","виньетка","края"],category:r,params:[(0,t.numberParam)("intensity","Amount",.5,0,1,.01),(0,t.numberParam)("radius","Radius",.9,.2,1.5,.01),(0,t.numberParam)("softness","Softness",.6,.05,1.2,.01)],wgsl:k,pack:({p:e})=>[(0,t.num)(e,"intensity",.5),(0,t.num)(e,"radius",.9),(0,t.num)(e,"softness",.6)]}),P=`
fn rgb2yiq(c: vec3f) -> vec3f {
    return vec3f(
        dot(c, vec3f(0.299, 0.587, 0.114)),
        dot(c, vec3f(0.596, -0.274, -0.322)),
        dot(c, vec3f(0.211, -0.523, 0.312))
    );
}
fn yiq2rgb(c: vec3f) -> vec3f {
    return vec3f(
        c.x + 0.956 * c.y + 0.621 * c.z,
        c.x - 0.272 * c.y - 0.647 * c.z,
        c.x - 1.106 * c.y + 1.703 * c.z
    );
}
fn effect(uv: vec2f) -> vec4f {
    let amount = P0().x;
    let tracking = P0().y;
    let px = texel().x;
    // tracking band rolling down the frame
    let band_y = fract(fx.time * 0.12);
    let in_band = smoothstep(0.0, 0.04, uv.y - band_y) * (1.0 - smoothstep(0.04, 0.09, uv.y - band_y));
    let line_jit = (hash11(floor(uv.y * fx.resolution.y / 2.0) + fx.frame * 3.1) - 0.5) * px * 2.0 * amount;
    var u = uv + vec2f(line_jit + in_band * tracking * amount * 0.02 * (hash11(fx.frame) - 0.3), 0.0);
    let base = src_bounded(u);
    // horizontal chroma smear
    var chroma = vec3f(0.0);
    for (var i = 0; i < 6; i++) {
        let o = (f32(i) - 1.0) * px * 3.0 * amount;
        chroma += rgb2yiq(src_bounded(u - vec2f(o, 0.0)).rgb);
    }
    chroma = chroma / 6.0;
    var yiq = vec3f(rgb2yiq(base.rgb).x, chroma.y * (1.0 - 0.2 * amount), chroma.z * (1.0 - 0.2 * amount));
    var c = yiq2rgb(yiq);
    // RGB split 3 px
    let rs = src_bounded(u + vec2f(px * 3.0 * amount, 0.0)).r;
    c.r = mix(c.r, rs, 0.5 * amount);
    // noise + scanlines
    let n = hash12(uv * fx.resolution + vec2f(fx.frame * 13.0, fx.frame * 7.0)) - 0.5;
    c = c + vec3f(n * 0.08 * amount) + vec3f(in_band * tracking * amount * 0.12 * n);
    let line = step(0.5, fract(uv.y * fx.resolution.y / 2.0));
    c = c * (1.0 - 0.1 * amount * line);
    return vec4f(clamp(c, vec3f(0.0), vec3f(1.0)), base.a);
}`,E=(0,t.defineShaderEffect)({type:"studio.vhs",name:"VHS",keywords:["vhs","кассета","ретро","retro"],category:i,params:[(0,t.numberParam)("amount","Amount",.7,0,1,.05),{key:"tracking",label:"Tracking band",type:"boolean",default:!0}],wgsl:P,pack:({p:e})=>[(0,t.num)(e,"amount",.7),(0,t.bool)(e,"tracking")]}),_=`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let amount = P0().x;
    let speed = P0().y;
    let col = P1().xyz;
    let t = fx.time * speed;
    let a = aspect();
    let p = uv * vec2f(a, 1.0);
    let c1 = vec2f((0.15 + 0.25 * sin(t * 0.7)) * a, 0.2 + 0.3 * cos(t * 0.5));
    let c2 = vec2f((0.85 + 0.2 * cos(t * 0.6 + 1.7)) * a, 0.75 + 0.2 * sin(t * 0.8 + 0.4));
    let g1 = exp(-pow(length(p - c1) / (0.45 * max(a, 1.0)), 2.0));
    let g2 = exp(-pow(length(p - c2) / (0.35 * max(a, 1.0)), 2.0));
    let leak = clamp((col * g1 + mix(col, vec3f(1.0, 0.3, 0.45), 0.5) * g2 * 0.8) * amount, vec3f(0.0), vec3f(1.0));
    let screen = vec3f(1.0) - (vec3f(1.0) - c.rgb) * (vec3f(1.0) - leak);
    return vec4f(screen, c.a);
}`,A=(0,t.defineShaderEffect)({type:"studio.lightLeak",name:"Light Leak",keywords:["light leak","засветка","плёнка","тёплый"],category:r,params:[(0,t.numberParam)("amount","Amount",.6,0,1,.01),(0,t.numberParam)("speed","Speed",1,0,4,.1),{key:"color",label:"Color",type:"color",default:"#ff7326"}],wgsl:_,pack:({p:e})=>[(0,t.num)(e,"amount",.6),(0,t.num)(e,"speed",1),0,0,...(0,t.rgb)(e,"color",[1,.45,.15])]}),T=`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let amount = P0().x;
    let r = texel() * P0().y;
    var blur = vec3f(0.0);
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            blur += src(uv + vec2f(f32(x), f32(y)) * r).rgb;
        }
    }
    blur = blur / 9.0;
    return vec4f(clamp(c.rgb + (c.rgb - blur) * amount, vec3f(0.0), vec3f(1.0)), c.a);
}`,C=(0,t.defineShaderEffect)({type:"studio.sharpen",name:"Sharpen",keywords:["sharpen","резкость","чёткость"],category:n,params:[(0,t.numberParam)("amount","Amount",.6,0,3,.05),(0,t.numberParam)("radius","Radius, px",1.5,.5,6,.1)],wgsl:T,pack:({p:e,width:a})=>[(0,t.num)(e,"amount",.6),(0,t.num)(e,"radius",1.5)*Math.max(1,a/1080)]});e.s(["studioEffects",0,[o,v,f,m,h,w,y,M,E,S,C,A,u]])},502801,e=>{"use strict";let t=(e,t,a)=>0+(512*e+t)*256+a,a=(e,t)=>524288+256*t+e,r=(e,t)=>589824+256*e+t,n=[2126,7152,722],i=[["R",1,0,0],["Mg",1,0,1],["B",0,0,1],["Cy",0,1,1],["G",0,1,0],["Yl",1,1,0]];e.s(["BINS_LENGTH",0,590848,"CB_DIV",0,1.8556,"CB_SCALE",0,18556,"CHANNEL_B",0,3,"CHANNEL_G",0,2,"CHANNEL_R",0,1,"CHANNEL_Y",0,0,"CR_DIV",0,1.5748,"CR_SCALE",0,15748,"HIST_OFFSET",0,589824,"KB",0,.0722,"KG",0,.7152,"KR",0,.2126,"LEVELS",0,256,"LUMA_WEIGHTS",0,n,"PLOT_MARGIN",0,.06,"SKIN_TONE_ANGLE",0,123,"TARGET_HALF",0,.025,"VEC_GAIN",0,2600,"VEC_OFFSET",0,524288,"VEC_RADIUS",0,.62,"VEC_SIZE",0,256,"WAVE_COLS",0,512,"WAVE_GAIN",0,60,"barTargets",0,function(e=.75){return i.map(([t,a,r,n])=>{var i,l;let o,{cb:s,cr:u}={y:o=.2126*(i=a*e)+r*e*.7152+.0722*(l=n*e),cb:(l-o)/1.8556,cr:(i-o)/1.5748};return{id:t,cb:s,cr:u,angle:(180*Math.atan2(u,s)/Math.PI+360)%360}})},"histIndex",0,r,"measureFrame",0,function({pixels:e,width:i,height:l,columns:o=512,stepX:s=1,stepY:u=1}){let c=new Uint32Array(590848),f=Math.max(1,Math.min(512,Math.round(o))),m=Math.max(1,Math.floor(i/s)),d=Math.max(1,Math.floor(l/u)),h=0;for(let o=0;o<d;o++){let d=Math.min(l-1,o*u+(u>>1));for(let l=0;l<m;l++){let o=Math.min(i-1,l*s+(s>>1)),u=(d*i+o)*4,m=e[u],p=e[u+1],v=e[u+2],g=function(e,t,a){let r=n[0]*e+n[1]*t+n[2]*a;return{y:Math.min(255,Math.floor((r+5e3)/1e4)),cb:Math.min(255,Math.floor((1e4*a-r+2375168)/18556)),cr:Math.min(255,Math.floor((1e4*e-r+2015744)/15748))}}(m,p,v),y=g.y,b=Math.min(f-1,Math.floor(o*f/i));c[t(0,b,y)]++,c[t(1,b,m)]++,c[t(2,b,p)]++,c[t(3,b,v)]++,c[a(g.cb,g.cr)]++,c[r(0,y)]++,c[r(1,m)]++,c[r(2,p)]++,c[r(3,v)]++,h++}}return{counts:c,columns:f,samples:h,perColumn:h/f}},"playbackStep",0,function(e,t){return Math.max(1,Math.ceil(Math.max(e/960,t/540)))},"readout",0,function(e){let t=e.samples||1,a=a=>{let n=0;for(let i=0;i<256;i++)if((n+=e.counts[r(0,i)])>=t*a)return i/255*100;return 100},n=0,i=0;for(let a of[1,2,3])n=Math.max(n,e.counts[r(a,0)]/t),i=Math.max(i,e.counts[r(a,255)]/t);return{low:a(.01),median:a(.5),high:a(.99),crushed:n,clipped:i}},"skinToneDirection",0,()=>({cb:Math.cos(123*Math.PI/180),cr:Math.sin(123*Math.PI/180)}),"traceLevel",0,(e,t)=>1-Math.exp(-e*t),"vecIndex",0,a,"waveIndex",0,t])},609764,e=>{"use strict";var t=e.i(20215),a=e.i(393e3);let r="qTrack",n=new Map,i=({x:e,y:t},a)=>({x:e*Math.cos(a)-t*Math.sin(a),y:e*Math.sin(a)+t*Math.cos(a)}),l=e=>e*Math.PI/180,o=e=>Math.max(0,Math.min(1,e));function s(e,t,r,n=!1){if(!t)return e;let o=t.rotation??0,u=o?(0,a.cropFillScale)({rotation:o,sourceWidth:r.width,sourceHeight:r.height}):1;if(n){let{x:a,y:n}=i({x:(t.x+e.x*t.width-.5)*r.width,y:(t.y+e.y*t.height-.5)*r.height},-l(o));return{x:.5+a/(r.width*u),y:.5+n/(r.height*u)}}let{x:c,y:f}=i({x:(e.x-.5)*r.width,y:(e.y-.5)*r.height},l(o));return{x:(.5+c*u/r.width-t.x)/t.width,y:(.5+f*u/r.height-t.y)/t.height}}e.s(["COLOR_MASK_TRACK_KEY",0,r,"colorMaskJob",0,(e,t)=>`color-mask:${e}:${t}`,"colorMaskTrack",0,function(e){let t=e[r];if("string"!=typeof t||!t)return null;if(n.has(t))return n.get(t)??null;let a=null;try{let e=JSON.parse(t),r=e?.tracker?.samples;"string"==typeof e?.mediaId&&Array.isArray(r)&&r.length>1&&r.every(e=>Array.isArray(e)&&e.length>=5&&e.every(Number.isFinite)&&e[3]>0&&e[4]>0)&&(a=e)}catch{}return n.size>=12&&n.delete(n.keys().next().value),n.set(t,a),a},"trackedMaskPose",0,function(e,a){if(!a||e.mediaId!==a.mediaId)return null;let r=(0,t.trackBoxAt)(e.tracker,a.seconds);if(!r)return null;let[n,o]=e.tracker.frame;if(!(n>0&&o>0))return null;let u=s({x:r.cx,y:r.cy},a.crop,a),c=(e,t)=>{let c=i({x:e,y:t},l(r.angle)),f=s({x:r.cx+c.x/n,y:r.cy+c.y/o},a.crop,a);return{x:f.x-u.x,y:f.y-u.y}};return{at:u,u:c(r.w*n/2,0),v:c(0,r.h*o/2)}},"trackedRect",0,function(e,t,a,r,n){if(!(Math.abs(a.width)>1&&Math.abs(a.height)>1&&n.width&&n.height))return null;let u=[e,{x:e.x,y:t.y},{x:t.x,y:e.y},t].map(e=>{let{x:t,y:o}=i({x:e.x-a.cx,y:e.y-a.cy},-l(a.rotation));return s({x:t/a.width+.5,y:o/a.height+.5},r,n,!0)}),c=o(Math.min(...u.map(e=>e.x))),f=o(Math.min(...u.map(e=>e.y))),m=o(Math.max(...u.map(e=>e.x)))-c,d=o(Math.max(...u.map(e=>e.y)))-f;return m>=.025&&d>=.025?[c,f,m,d]:null}])},811511,e=>{"use strict";var t=e.i(502801),a=e.i(609764);let r=["hueHue","hueSat","hueLum","lumSat","satSat"],n=new Set(["hueHue","hueSat","hueLum"]),i={qHue:[0,0,360,1],qHueW:[360,0,360,1],qHueSoft:[12,0,90,1],qSatLo:[0,0,1,.001],qSatHi:[1,0,1,.001],qSatSoft:[.05,0,.5,.001],qLumLo:[0,0,1,.001],qLumHi:[1,0,1,.001],qLumSoft:[.05,0,.5,.001],qBlur:[0,0,100,1],qBlackClip:[0,0,1,.001],qWhiteClip:[1,0,1,.001]},l="windows",o="view",s={qHue:"Hue",qHueW:"Hue width",qHueSoft:"Hue softness",qSatLo:"Saturation low",qSatHi:"Saturation high",qSatSoft:"Saturation softness",qLumLo:"Luminance low",qLumHi:"Luminance high",qLumSoft:"Luminance softness",qBlur:"Matte blur",qBlackClip:"Black clip",qWhiteClip:"White clip"},u=[...r.map(e=>({key:e,label:e,type:"text",default:""})),{key:"qOn",label:"Color Mask",type:"boolean",default:!1},{key:"qInvert",label:"Invert",type:"boolean",default:!1},...Object.entries(i).map(([e,t])=>((e,t,[a,r,n,i])=>({key:e,label:t,type:"number",default:a,min:r,max:n,step:i}))(e,s[e]??e,t)),{key:a.COLOR_MASK_TRACK_KEY,label:"Track Color Mask",type:"text",default:""},{key:l,label:"Windows",type:"text",default:""}],c={hueCurves:[...r],qualifier:["qOn","qInvert",...Object.keys(i),a.COLOR_MASK_TRACK_KEY],windows:[l]};function f(e,t){let a=i[t],r=e[t],n="number"==typeof r?r:Number.parseFloat(String(r??""));return Number.isFinite(n)?Math.min(a[2],Math.max(a[1],n)):a[0]}let m=e=>!0===e||"true"===e||1===e,d=e=>m(e.qOn);function h([e,a,r]){let n=Math.max(e,a,r),i=n-Math.min(e,a,r),l=0;return i>1e-6&&(l=(n===e?(a-r)/i%6:n===a?(r-e)/i+2:(e-a)/i+4)*60)<0&&(l+=360),{hue:l,sat:n>1e-6?i/n:0,lum:t.KR*e+t.KG*a+t.KB*r}}function p(e,t,a){let r=Math.min(1,Math.max(0,(a-e)/(t-e)));return r*r*(3-2*r)}let v=e=>e<0?0:e>1?1:e;function g(e){if(0===e.length)return null;let t=[...e].map(e=>(e%360+360)%360).sort((e,t)=>e-t),a=t.length-1,r=t[0]+360-t[t.length-1];for(let e=0;e<t.length-1;e++){let n=t[e+1]-t[e];n>r&&(r=n,a=e)}let n=t[(a+1)%t.length],i=360-r;return{centre:(n+i/2)%360,width:i}}e.s(["FLAG_HUE_CURVES",0,8,"FLAG_KEYED",0,16,"HUE_CURVE_KEYS",0,r,"MAX_WINDOWS",0,4,"PERIODIC_CURVES",0,n,"QUALIFIER_NUMBERS",0,i,"SECONDARY_GROUP_KEYS",0,c,"SECONDARY_PARAMS",0,u,"VIEW_HIGHLIGHT",0,2,"VIEW_KEY",0,o,"VIEW_MATTE",0,1,"VIEW_OFF",0,0,"WINDOWS_KEY",0,l,"band",0,function(e,t,a,r){let n=Math.max(1e-4,r);return(t<=0?1:p(t-n,t,e))*(a>=1?1:1-p(a,a+n,e))},"hueBand",0,function(e,t,a,r){return a>=360?1:1-p(a/2,a/2+Math.max(1e-4,r),Math.abs(((e-t)%360+540)%360-180))},"matteUniforms",0,function(e,t){return[+!!d(e),f(e,"qHue"),f(e,"qHueW"),Math.max(1e-4,f(e,"qHueSoft")),f(e,"qSatLo"),f(e,"qSatHi"),Math.max(1e-4,f(e,"qSatSoft")),+!!m(e.qInvert),f(e,"qLumLo"),f(e,"qLumHi"),Math.max(1e-4,f(e,"qLumSoft")),+!!t,f(e,"qBlackClip"),f(e,"qWhiteClip"),0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]},"qNumber",0,f,"qualifierFromSamples",0,function(e,t,a){if(0===e.length)return{};let r=e.map(h);if("remove"===a)return function(e,t){let a={qOn:!0};var r="qLumLo",n="qLumHi",i=e.map(e=>e.lum);let l=f(t,r),o=f(t,n);for(let e of i)e<l||e>o||(e-l<o-e?l=Math.min(o,e+.02):o=Math.max(l,e-.02));return a[r]=l,a[n]=o,a}(r,t);let n=Math.min(...r.map(e=>e.lum)),i=Math.max(...r.map(e=>e.lum)),l=Math.min(...r.map(e=>e.sat)),o=Math.max(...r.map(e=>e.sat)),s=g(r.filter(e=>e.sat>.04).map(e=>e.hue)),u={qOn:!0,qLumLo:v(n-.04),qLumHi:v(i+.04),qSatLo:v(l-.04),qSatHi:v(o+.04),...s?{qHue:s.centre,qHueW:Math.min(360,s.width+16)}:{qHue:0,qHueW:360}};if("add"===a&&d(t)){let e,a,r=f(t,"qHueW"),n=r>=360||!s?{qHue:f(t,"qHue"),qHueW:r>=360?360:r}:(a=g([(e=f(t,"qHue"))-r/2,e+r/2,s.centre-s.width/2,s.centre+s.width/2].map(e=>(e%360+360)%360)))?{qHue:a.centre,qHueW:Math.min(360,a.width+16)}:{qHue:e,qHueW:r};u={qOn:!0,qLumLo:Math.min(f(t,"qLumLo"),u.qLumLo),qLumHi:Math.max(f(t,"qLumHi"),u.qLumHi),qSatLo:Math.min(f(t,"qSatLo"),u.qSatLo),qSatHi:Math.max(f(t,"qSatHi"),u.qSatHi),...n}}return u},"qualifierOn",0,d,"smoothstep",0,p,"viewOf",0,function(e){let t=Number(e[o]??0);return 1===t||2===t?t:0}])},610426,e=>{"use strict";let t="0,0;1,1",a=e=>e<0?0:e>1?1:e;function r(e){let r="string"==typeof e&&e.trim()?e:t,n=new Map;for(let e of r.split(";")){let[t,r]=e.split(","),i=Number.parseFloat(t),l=Number.parseFloat(r);Number.isFinite(i)&&Number.isFinite(l)&&n.set(Math.round(1e4*a(i))/1e4,a(l))}let i=[...n.entries()].sort((e,t)=>e[0]-t[0]).slice(0,16);return i.length>0?i:[[0,0],[1,1]]}let n=e=>e<0?-1:1;e.s(["IDENTITY_CURVE",0,t,"MAX_CURVE_POINTS",0,16,"addPoint",0,function(e,t){if(e.length>=16)return null;let r=Math.round(1e4*a(t[0]))/1e4;return e.some(([e])=>.01>Math.abs(e-r))?null:[...e,[r,a(t[1])]].sort((e,t)=>e[0]-t[0])},"formatPoints",0,function(e){return[...e].sort((e,t)=>e[0]-t[0]).map(([e,t])=>`${+a(e).toFixed(4)},${+a(t).toFixed(4)}`).join(";")},"isIdentityCurve",0,function(e){var t;return!((t=r(e)).length<2)&&t.every(([e,t])=>1e-6>Math.abs(e-t))&&t[0][0]<=1e-6&&t[t.length-1][0]>=1-1e-6},"monotoneCurve",0,function(e){let t=[...e].sort((e,t)=>e[0]-t[0]),r=t.length;if(0===r)return e=>a(e);if(1===r){let e=t[0][1];return()=>e}let i=t.map(e=>e[0]),l=t.map(e=>e[1]),o=Array(r).fill(0);if(2===r){let e=(l[1]-l[0])/(i[1]-i[0]||1e-12);o[0]=e,o[1]=e}else{var s,u,c,f,m,d;for(let e=1;e<r-1;e++)o[e]=function(e,t,a,r,i,l){let o=a-e,s=i-a,u=(r-t)/(o||1e-12),c=(l-r)/(s||1e-12),f=(u*s+c*o)/(o+s);return(n(u)+n(c))*Math.min(Math.abs(u),Math.abs(c),.5*Math.abs(f))||0}(i[e-1],l[e-1],i[e],l[e],i[e+1],l[e+1]);o[0]=(s=i[1]-i[0],u=l[1]-l[0],c=o[1],s?(3*u/s-c)/2:c),o[r-1]=(f=i[r-1]-i[r-2],m=l[r-1]-l[r-2],d=o[r-2],f?(3*m/f-d)/2:d)}return e=>{if(e<=i[0])return a(l[0]);if(e>=i[r-1])return a(l[r-1]);let t=0;for(;t<r-2&&e>i[t+1];)t++;let n=i[t+1]-i[t];if(n<=0)return a(l[t+1]);let s=(e-i[t])/n,u=s*s,c=u*s;return a(l[t]*(2*c-3*u+1)+n*o[t]*(c-2*u+s)+l[t+1]*(-2*c+3*u)+n*o[t+1]*(c-u))}},"parsePoints",0,r])},82313,e=>{"use strict";var t=e.i(610426),a=e.i(811511);let r=e=>e<0?0:e>1?1:e;function n(e){if("string"!=typeof e||!e.trim())return[];let a=new Map;for(let t of e.split(";")){let[e,n]=t.split(","),i=Number.parseFloat(e),l=Number.parseFloat(n);Number.isFinite(i)&&Number.isFinite(l)&&a.set(Math.round(1e4*r(i))/1e4,r(l))}return[...a.entries()].sort((e,t)=>e[0]-t[0]).slice(0,t.MAX_CURVE_POINTS)}function i(e,r){if(0===r.length)return()=>.5;if(!a.PERIODIC_CURVES.has(e))return 1===r.length?()=>r[0][1]:(0,t.monotoneCurve)(r);let n=r.filter(([e])=>e<1-1e-9),i=n.length>0?n:[[0,r[0][1]]];if(1===i.length)return()=>i[0][1];let l=[...i.map(([e,t])=>[e-1,t]),...i,...i.map(([e,t])=>[e+1,t])],o=(0,t.monotoneCurve)(l);return e=>o((e%1+1)%1)}e.s(["NEUTRAL_SNAP",0,1e-4,"deltaCurve",0,i,"formatDeltaPoints",0,e=>0===e.length?"":(0,t.formatPoints)(e),"hueRowCurve",0,function(e,t){return i(a.HUE_CURVE_KEYS[e],n(t))},"isFlatCurve",0,function(e){return n(e).every(([,e])=>1e-6>Math.abs(e-.5))},"parseDeltaPoints",0,n,"pointsAroundHue",0,function(e,n,l,o=.07){let s=i(n,e),u=e=>a.PERIODIC_CURVES.has(n)?(e%1+1)%1:r(e),c=[u(l-o),u(l),u(l+o)].map(e=>[Math.round(1e4*e)/1e4,s(e)]),f=[...e];for(let e of c){if(f.length>=t.MAX_CURVE_POINTS)break;f.some(([t])=>.01>Math.abs(t-e[0]))||f.push(e)}return f.sort((e,t)=>e[0]-t[0])}])},198697,e=>{"use strict";var t=e.i(724978),a=e.i(963144),r=e.i(610426),n=e.i(82313),i=e.i(811511);let l=["curveM","curveR","curveG","curveB"],o="grade:curves:";function s(e){return l.every(t=>(0,r.isIdentityCurve)(e[t]))}let u=new Map,c=new Map;function f(e){return i.HUE_CURVE_KEYS.every(t=>(0,n.isFlatCurve)(e[t]))}function m(e){if(s(e)&&f(e))return null;let a=[...l.map(t=>"string"==typeof e[t]&&e[t].trim()?e[t]:r.IDENTITY_CURVE),...i.HUE_CURVE_KEYS.map(t=>"string"==typeof e[t]?e[t]:"")],n=`${o}${(0,t.hashString)(a.join("|"))}`;return u.has(n)||u.set(n,a),n}function d(e){if(!e.startsWith(o))return null;let t=c.get(e);if(!t){let a=u.get(e);if(!a)return null;t=function(e){let t=new Uint8ClampedArray(16384);for(let a=0;a<16;a++){let o=a-l.length,s=o>=0&&o<i.HUE_CURVE_KEYS.length?(0,n.hueRowCurve)(o,e[a]):(0,r.monotoneCurve)((0,r.parsePoints)(e[a]??r.IDENTITY_CURVE));for(let e=0;e<256;e++){let[r,n]=function(e){let t=Math.round(65535*Math.min(1,Math.max(0,e)));return[t>>8,255&t]}(s(e/255)),i=(256*a+e)*4;t[i]=r,t[i+1]=n,t[i+2]=0,t[i+3]=255}}return t}(a),c.set(e,t)}return{width:256,height:16,pixels:t}}function h(e,t){let a=new Float32Array(256);for(let r=0;r<256;r++){let n=(256*t+r)*4;a[r]=(256*e[n]+e[n+1])/65535}return a}(0,a.onMemoryPressure)(()=>{u.clear(),c.clear()}),e.s(["CURVE_KEYS",0,l,"STRIP_WIDTH",0,256,"curveTables",0,function(e){if(s(e))return null;let t=m(e);if(!t)return null;let a=d(t);return a?[0,1,2,3].map(e=>h(a.pixels,e)):null},"curvesNeutral",0,s,"curvesStrip",0,d,"curvesTextureId",0,m,"hueCurveTables",0,function(e){if(f(e))return null;let t=m(e);if(!t)return null;let a=d(t);return a?i.HUE_CURVE_KEYS.map((e,t)=>h(a.pixels,l.length+t)):null},"hueCurvesNeutral",0,f,"sampleRow",0,function(e,t){let a=255*Math.min(1,Math.max(0,t)),r=Math.floor(a),n=Math.min(r+1,255);return e[r]+(e[n]-e[r])*(a-r)}])},584308,137091,e=>{"use strict";e.s(["CHANNELS",()=>m,"FLAG_CURVES",()=>b,"FLAG_HUE",()=>x,"FLAG_LUT",()=>w,"NODE_NUMBERS",()=>p,"NODE_NUMBER_DEFAULTS",()=>v,"WHEEL_IDS",()=>f,"WHEEL_SPEC",()=>h,"gradeColor",()=>T,"gradeUniforms",()=>A,"linearToOklab",()=>E,"nodeNumber",()=>g,"oklabToLinear",()=>_,"primaryNumbers",()=>y,"puckToRgb",()=>C,"rgbToPuck",()=>I,"wheelParam",()=>d],584308);var t=e.i(502801);e.s(["CHROMA_FULL",()=>n,"applyHueCurves",()=>u,"oklchOf",()=>l,"rgbOfOklch",()=>o],137091);var a=e.i(811511),r=e.i(82313);let n=.32,i=(e,t)=>Math.sign(e)*Math.abs(e)**t;function l(e){let[t,a,r]=E(e.map(e=>i(e,2.2))),n=Math.atan2(r,a)/(2*Math.PI);return{L:t,C:Math.hypot(a,r),h:n<0?n+1:n}}function o(e,t,a){return _([e,t*Math.cos(2*a*Math.PI),t*Math.sin(2*a*Math.PI)]).map(e=>Math.min(1,Math.max(0,i(e,1/2.2))))}let s=e=>Math.abs(e-.5)<r.NEUTRAL_SNAP?.5:e;function u(e,t,r){let[l,o,u]=E(e.map(e=>i(e,2.2))),c=Math.hypot(o,u),f=Math.atan2(u,o)/(2*Math.PI),m=f<0?f+1:f,d=(0,a.smoothstep)(0,.04,c),h=s(r(t[0],m)),p=s(r(t[1],m)),v=s(r(t[2],m)),g=s(r(t[3],l)),y=s(r(t[4],Math.min(1,Math.max(0,c/n)))),b=(m+(h-.5))*2*Math.PI,w=c*(1+(2*p-1)*d)*(2*g)*(2*y);return _([l*(1+(v-.5)*d),w*Math.cos(b),w*Math.sin(b)]).map(e=>i(e,1/2.2))}var c=e.i(198697);let f=["lift","gamma","gain","offset"],m=["R","G","B","M"],d=(e,t)=>`${e}${t}`,h={lift:{neutral:0,min:-1,max:1,step:.001,amount:.08},gamma:{neutral:1,min:.1,max:4,step:.001,amount:.12},gain:{neutral:1,min:0,max:4,step:.001,amount:.2},offset:{neutral:0,min:-1,max:1,step:.001,amount:.08}},p={contrast:[1,0,2,.01],pivot:[.435,0,1,.001],saturation:[1,0,2,.01],hue:[0,-180,180,1],temperature:[0,-100,100,1],tint:[0,-100,100,1],vibrance:[0,-100,100,1],shadows:[0,-100,100,1],highlights:[0,-100,100,1],mix:[100,0,100,1],lutMix:[100,0,100,1]},v={...Object.fromEntries(f.flatMap(e=>m.map(t=>[d(e,t),h[e].neutral]))),...Object.fromEntries(Object.entries(p).map(([e,t])=>[e,t[0]]))};function g(e,t){let a=v[t]??0,r=e[t],n="number"==typeof r?r:Number.parseFloat(String(r??""));return Number.isFinite(n)?n:a}function y(e){let t=g(e,"temperature")/100,a=[1+.3*t,1-.25*(g(e,"tint")/100),1-.3*t].map(e=>Math.max(0,e)**(1/2.2)),r=(t,a)=>g(e,d(t,m[a]));return{wb:a,offset:[0,1,2].map(t=>r("offset",t)+g(e,"offsetM")+r("lift",t)+g(e,"liftM")),slope:[0,1,2].map(t=>{let a=r("gain",t)*g(e,"gainM");return 1/Math.max(1/(0===a?1:a)+(r("lift",t)+g(e,"liftM"))-0,.05)}),gamma:[0,1,2].map(t=>1/Math.max(.01,r("gamma",t)*g(e,"gammaM")))}}let b=1,w=2,x=4,M=e=>t.KR*e[0]+t.KG*e[1]+t.KB*e[2],k=e=>e<0?0:e>1?1:e,S=(e,t,a)=>e+(t-e)*a,P=(e,t)=>Math.sign(e)*Math.abs(e)**t;function E([e,t,a]){let r=Math.cbrt(.4122214708*e+.5363325363*t+.0514459929*a),n=Math.cbrt(.2119034982*e+.6806995451*t+.1073969566*a),i=Math.cbrt(.0883024619*e+.2817188376*t+.6299787005*a);return[.2104542553*r+.793617785*n-.0040720468*i,1.9779984951*r-2.428592205*n+.4505937099*i,.0259040371*r+.7827717662*n-.808675766*i]}function _([e,t,a]){let r=(e+.3963377774*t+.2158037573*a)**3,n=(e-.1055613458*t-.0638541728*a)**3,i=(e-.0894841775*t-1.291485548*a)**3;return[4.0767416621*r-3.3077115913*n+.2309699292*i,-1.2684380046*r+2.6097574011*n-.3413193965*i,-.0041960863*r-.7034186147*n+1.707614701*i]}function A(e,{curves:t,lut:a,lutSize:r}){let{wb:n,offset:i,slope:l,gamma:o}=y(e),s=g(e,"hue")*Math.PI/180,u=(t?b:0)|(a?w:0)|(Math.abs(s)>1e-6?x:0);return[...n,g(e,"contrast"),...i,g(e,"pivot"),...l,g(e,"saturation"),...o,s,g(e,"vibrance")/100,g(e,"shadows")/100,g(e,"highlights")/100,g(e,"mix")/100,g(e,"lutMix")/100,r,u,0,0,0,0,0,0,0,0,0]}function T(e,t,a=null){let{wb:r,offset:n,slope:i,gamma:l}=y(t),o=[e[0]*r[0],e[1]*r[1],e[2]*r[2]];o=(o=(o=o.map((e,t)=>e+n[t])).map((e,t)=>(e-0)*i[t]+0)).map((e,t)=>Math.sign(e-0)*(Math.abs(e-0)/1)**l[t]*1+0);let s=g(t,"contrast"),f=g(t,"pivot"),m=M((o=o.map(e=>(e-f)*s+f)).map(k)),d=g(t,"shadows")/100,h=g(t,"highlights")/100;o=o.map(e=>e+.35*d*(1-m)*(1-m)+.35*h*m*m);let p=(0,c.curveTables)(t);p&&(o=o.map(e=>(0,c.sampleRow)(p[0],e)),o=[(0,c.sampleRow)(p[1],o[0]),(0,c.sampleRow)(p[2],o[1]),(0,c.sampleRow)(p[3],o[2])]);let v=g(t,"hue")*Math.PI/180;Math.abs(v)>1e-6&&(o=function(e,t){let[a,r,n]=E(e.map(e=>P(e,2.2))),i=Math.cos(t),l=Math.sin(t);return _([a,r*i-n*l,r*l+n*i]).map(e=>P(e,1/2.2))}(o,v));let b=(0,c.hueCurveTables)(t);b&&(o=u(o,b,c.sampleRow));let w=g(t,"saturation"),x=M(o);o=o.map(e=>x+w*(e-x));let A=g(t,"vibrance")/100;x=M(o);let C=k(Math.max(...o)-Math.min(...o));if(o=o.map(e=>S(x,e,1+A*(1-C))),a){let e=function(e,t){let a,r=e.size-1,n=t.map(e=>k(e)*r),i=n.map(e=>Math.min(Math.floor(e),r-1)),[l,o,s]=n.map((e,t)=>e-i[t]),[u,c,f]=i,m=(t,a,r)=>{var n,i,l;let o,s;return n=u+t,i=c+a,l=f+r,s=(i*(o=e.size)*o+l*o+n)*4,[e.pixels[s]/255,e.pixels[s+1]/255,e.pixels[s+2]/255]},d=m(0,0,0),h=m(1,1,1);a=l>o?o>s?[[1-l,d],[l-o,m(1,0,0)],[o-s,m(1,1,0)],[s,h]]:l>s?[[1-l,d],[l-s,m(1,0,0)],[s-o,m(1,0,1)],[o,h]]:[[1-s,d],[s-l,m(0,0,1)],[l-o,m(1,0,1)],[o,h]]:s>o?[[1-s,d],[s-o,m(0,0,1)],[o-l,m(0,1,1)],[l,h]]:s>l?[[1-o,d],[o-s,m(0,1,0)],[s-l,m(0,1,1)],[l,h]]:[[1-o,d],[o-l,m(0,1,0)],[l-s,m(1,1,0)],[s,h]];let p=[0,0,0];for(let[e,t]of a)for(let a=0;a<3;a++)p[a]+=e*t[a];return p}(a,o),r=g(t,"lutMix")/100;o=o.map((t,a)=>S(k(t),e[a],r))}o=o.map(k);let I=g(t,"mix")/100;return[S(e[0],o[0],I),S(e[1],o[1],I),S(e[2],o[2],I)]}function C(e,a,r){let n=e*r*t.CB_DIV,i=a*r*t.CR_DIV,l=-(t.KR*i+t.KB*n)/t.KG;return[i,l,n]}function I(e,a){let r=M(e);return[(e[2]-r)/t.CB_DIV/a,(e[0]-r)/t.CR_DIV/a]}},299309,e=>{"use strict";let t=new WeakMap,a=new WeakMap;e.s(["IncompleteRenderError",0,class extends Error{issues;constructor(e,t=[]){super(e),this.name="IncompleteRenderError",this.issues=t}},"attachPassGroupOwner",0,function(e,a){0!==e.length&&t.set(e,a)},"getFrameShaderOwner",0,function(e,t){return a.get(e)?.get(t)},"getPassGroupOwner",0,function(e){return t.get(e)},"setFrameShaderOwners",0,function(e,t){0!==t.size&&a.set(e,t)}])},145318,e=>{"use strict";function t(e,t){let a=t.visitLayerPassGroups(e.effectPassGroups,e,"preMask");if(a&&(e.effectPassGroups=a),e.afterMaskPassGroups&&e.afterMaskPassGroups.length>0){let a=t.visitLayerPassGroups(e.afterMaskPassGroups,e,"postMask");a&&(e.afterMaskPassGroups=a)}}e.s(["visitFrameItems",0,function e(a,r){for(let n of a){if("layer"===n.type){t(n,r);continue}if("transition"===n.type){n.from&&t(n.from,r),n.to&&t(n.to,r);let e=r.visitScenePassGroups(n.effectPassGroups,n);e&&(n.effectPassGroups=e);continue}if("sceneTransition"===n.type){e(n.from,r),e(n.to,r);let t=r.visitScenePassGroups(n.effectPassGroups,n);t&&(n.effectPassGroups=t);continue}let a=r.visitScenePassGroups(n.effectPassGroups,n);a&&(n.effectPassGroups=a)}}])},660342,e=>{"use strict";var t=e.i(724978),a=e.i(299309),r=e.i(145318);let n=[],i=new WeakMap;e.s(["collectAuxTextures",0,function({items:e,textures:l,canvas:o={width:0,height:0}}){let s=[],u=new Set,c=(e,r)=>{let o=!1,c=e.map(e=>{let c=!1,f=e.map(e=>{let a=null;if((e.textures??[]).forEach((o,c)=>{if(null==o||o.length>0&&l.has(o))return;let f=o.length>0?function(e,a){let r=(0,t.getLutStrip)(e);if(!r&&a&&e.startsWith("lut:custom:")){let n=(0,t.getAttachedCustomLutPayload)(a,e);n&&(r=(0,t.rehydrateLutStrip)(e,n))}if(!r)return null;let n=i.get(r);if(n)return n;let l={kind:"rendered",id:e,contentHash:e,width:r.width,height:r.height,draw:e=>e.putImageData(new ImageData(r.pixels,r.width,r.height),0,0)};return i.set(r,l),l}(o,e)??function(e,t){for(let a of n){let r=a(e,t);if(r)return r}return null}(o,r):null;if(!f){let t=`${e.shader}\0${o}\0${r.owner}`;u.has(t)||(u.add(t),s.push({shader:e.shader,textureId:o,owner:r.owner}));return}l.has(f.id)||l.set(f.id,f),f.id!==o&&((a??=[...e.textures??[]])[c]=f.id)}),!a)return e;c=!0;let o={...e,textures:a};return(0,t.copyAttachedCustomLutPayloads)(e,o),o});if(!c)return e;o=!0;let m=(0,a.getPassGroupOwner)(e);return m&&(0,a.attachPassGroupOwner)(f,m),f});return o?c:e},f={quad:null,canvas:o,owner:"canvas"};return(0,r.visitFrameItems)(e,{visitLayerPassGroups:(e,t)=>c(e,{quad:t.transform,canvas:o,owner:t.textureId,maskSource:t.maskSource}),visitScenePassGroups:e=>c(e,f)}),s},"registerAuxTextureProvider",0,function(e){n.includes(e)||n.push(e)}])},840592,e=>{"use strict";var t=e.i(660342),a=e.i(963144),r=e.i(811511),n=e.i(609764);let i=null;e.A(357383).then(e=>{i=e.masksRegistry});let l=[{type:"ellipse",label:"Circle"},{type:"rectangle",label:"Rectangle"},{type:"split",label:"Gradient"},{type:"freeform",label:"Pen"}],o=new Set(l.map(e=>e.type)),s="grade:win:";function u(e){let t=e[r.WINDOWS_KEY];if("string"!=typeof t||!t.trim())return[];try{let e=JSON.parse(t);if(!Array.isArray(e))return[];return e.filter(e=>!!e&&"object"==typeof e&&"string"==typeof e.id&&o.has(e.type)&&!!e.params&&"object"==typeof e.params).slice(0,r.MAX_WINDOWS)}catch{return[]}}function c(e){let t=0x811c9dc5;for(let a=0;a<e.length;a++)t^=e.charCodeAt(a),t=Math.imul(t,0x1000193);return(t>>>0).toString(36)}let f=new Map,m=new WeakMap;function d(e,t){let a=Math.max(1,Math.round(e)),r=Math.max(1,Math.round(t)),n="u">typeof OffscreenCanvas?new OffscreenCanvas(a,r):Object.assign(document.createElement("canvas"),{width:a,height:r}),i=n.getContext("2d");return i?{canvas:n,ctx:i}:null}(0,a.onMemoryPressure)(()=>f.clear());let h=new WeakMap;(0,t.registerAuxTextureProvider)(function(e,t){if(!e.startsWith(s))return null;let a=f.get(e);if(!a)return null;let{list:r,track:l}=a,o=l?(0,n.trackedMaskPose)(l,t.maskSource):null,{width:u,height:c}=t.canvas,m=t.quad??{centerX:u/2,centerY:c/2,width:u,height:c,rotationDegrees:0,flipX:!1,flipY:!1};return{kind:"rendered",id:`${e}@${t.owner}`,contentHash:`${e}:${m.centerX}:${m.centerY}:${m.width}:${m.height}:${m.rotationDegrees}:${+!!m.flipX}:${+!!m.flipY}:${u}x${c}:${i?"drawn":"empty"}:${o?JSON.stringify(o):"static"}`,width:u,height:c,draw:e=>{r.length&&function(e,t,a,r,n){if(e.fillStyle="#000",e.fillRect(0,0,r,n),i)for(let s of t){var l,o;let t=d(a.width,a.height),u=d(r,n);if(!t||!u)continue;let{body:c}=i.get(s.type).renderer,f=Math.round(a.width),m=Math.round(a.height),h=s.params;t.ctx.fillStyle="white","fillPath"===c.kind?t.ctx.fill(c.buildPath({resolvedParams:h,width:a.width,height:a.height})):"drawOpaque"===c.kind?c.drawOpaque({resolvedParams:h,ctx:t.ctx,width:f,height:m}):c.drawWithFeather({resolvedParams:h,ctx:t.ctx,width:f,height:m,feather:s.params.feather}),u.ctx.fillStyle="#000",u.ctx.fillRect(0,0,r,n);let p="drawWithFeather"===c.kind?0:s.params.feather/2;p>0&&(u.ctx.filter=`blur(${p}px)`),l=u.ctx,o=t.canvas,l.save(),(0!==a.rotationDegrees||a.flipX||a.flipY)&&(l.translate(a.centerX,a.centerY),l.rotate(a.rotationDegrees*Math.PI/180),l.scale(a.flipX?-1:1,a.flipY?-1:1),l.translate(-a.centerX,-a.centerY)),l.drawImage(o,a.centerX-a.width/2,a.centerY-a.height/2,a.width,a.height),l.restore(),u.ctx.filter="none",s.params.inverted&&(u.ctx.globalCompositeOperation="difference",u.ctx.fillStyle="#fff",u.ctx.fillRect(0,0,r,n),u.ctx.globalCompositeOperation="source-over"),e.save(),e.globalCompositeOperation="lighten",e.drawImage(u.canvas,0,0),e.restore()}}(e,r,m,u,c),o?function(e,t,a,r,n,i){let l=i?h.get(e):void 0;if(i&&(!l||l.canvas.width!==r||l.canvas.height!==n)){if(!(l=d(r,n)??void 0))return;h.set(e,l)}let o=l?.ctx??e;o.fillStyle="#000",o.fillRect(0,0,r,n),o.save(),o.translate(t.centerX,t.centerY),o.rotate(t.rotationDegrees*Math.PI/180),o.scale(t.width*(t.flipX?-1:1),t.height*(t.flipY?-1:1)),o.translate(-.5,-.5),o.transform(a.u.x,a.u.y,a.v.x,a.v.y,a.at.x,a.at.y);let s=o.createRadialGradient(0,0,.78,0,0,1);s.addColorStop(0,"#fff"),s.addColorStop(1,"#000"),o.fillStyle=s,o.fillRect(-1,-1,2,2),o.restore(),l&&(e.save(),e.globalCompositeOperation="multiply",e.drawImage(l.canvas,0,0),e.restore())}(e,m,o,u,c,r.length>0):r.length||(e.fillStyle="#fff",e.fillRect(0,0,u,c))}}}),e.s(["WINDOW_KINDS",0,l,"formatWindows",0,e=>0===e.length?"":JSON.stringify(e.slice(0,r.MAX_WINDOWS)),"parseWindows",0,u,"windowsTextureId",0,function(e){let t=u(e).filter(e=>!e.off&&("freeform"!==e.type||e.params.closed&&e.params.path.length>=3)),a=(0,r.qualifierOn)(e)?(0,n.colorMaskTrack)(e):null;if(0===t.length&&!a)return null;a&&!m.has(a)&&m.set(a,c(String(e[n.COLOR_MASK_TRACK_KEY])));let i=`${s}${c(JSON.stringify(t.map(({off:e,...t})=>t)))}${a?`:${m.get(a)}`:""}`;return f.has(i)||(f.size>=256&&f.delete(f.keys().next().value),f.set(i,{list:t,track:a})),i}])},943922,e=>{"use strict";var t=e.i(584308),a=e.i(198697),r=e.i(811511),n=e.i(137091),i=e.i(840592),l=e.i(971110),o=e.i(610426),s=e.i(724978),u=e.i(68207),c=e.i(901364),f=e.i(660342),m=e.i(419549);let d="studio.grade",h=`
fn curve_at(x: f32, row: i32) -> f32 {
    let pos = clamp(x, 0.0, 1.0) * ${a.STRIP_WIDTH-1}.0;
    let i0 = i32(floor(pos));
    let i1 = min(i0 + 1, ${a.STRIP_WIDTH-1});
    let f = pos - f32(i0);
    let a = textureLoad(aux0_tex, vec2i(i0, row), 0);
    let b = textureLoad(aux0_tex, vec2i(i1, row), 0);
    let va = (a.r * 255.0 * 256.0 + a.g * 255.0) / 65535.0;
    let vb = (b.r * 255.0 * 256.0 + b.g * 255.0) / 65535.0;
    return mix(va, vb, f);
}
fn spow3(v: vec3f, e: f32) -> vec3f { return sign(v) * pow(abs(v), vec3f(e)); }
fn rotate_hue(c: vec3f, radians: f32) -> vec3f {
    let lin = spow3(c, 2.2);
    let lms = vec3f(
        0.4122214708 * lin.r + 0.5363325363 * lin.g + 0.0514459929 * lin.b,
        0.2119034982 * lin.r + 0.6806995451 * lin.g + 0.1073969566 * lin.b,
        0.0883024619 * lin.r + 0.2817188376 * lin.g + 0.6299787005 * lin.b);
    let q = spow3(lms, 1.0 / 3.0);
    let L = 0.2104542553 * q.x + 0.7936177850 * q.y - 0.0040720468 * q.z;
    let a = 1.9779984951 * q.x - 2.4285922050 * q.y + 0.4505937099 * q.z;
    let b = 0.0259040371 * q.x + 0.7827717662 * q.y - 0.8086757660 * q.z;
    let cs = cos(radians);
    let sn = sin(radians);
    let a2 = a * cs - b * sn;
    let b2 = a * sn + b * cs;
    let l_ = L + 0.3963377774 * a2 + 0.2158037573 * b2;
    let m_ = L - 0.1055613458 * a2 - 0.0638541728 * b2;
    let s_ = L - 0.0894841775 * a2 - 1.2914855480 * b2;
    let l3 = l_ * l_ * l_;
    let m3 = m_ * m_ * m_;
    let s3 = s_ * s_ * s_;
    let res = vec3f(
        4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
        -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
        -0.0041960863 * l3 - 0.7034186147 * m3 + 1.7076147010 * s3);
    return spow3(res, 1.0 / 2.2);
}
fn to_oklab(lin: vec3f) -> vec3f {
    let q = spow3(vec3f(
        0.4122214708 * lin.r + 0.5363325363 * lin.g + 0.0514459929 * lin.b,
        0.2119034982 * lin.r + 0.6806995451 * lin.g + 0.1073969566 * lin.b,
        0.0883024619 * lin.r + 0.2817188376 * lin.g + 0.6299787005 * lin.b), 1.0 / 3.0);
    return vec3f(
        0.2104542553 * q.x + 0.7936177850 * q.y - 0.0040720468 * q.z,
        1.9779984951 * q.x - 2.4285922050 * q.y + 0.4505937099 * q.z,
        0.0259040371 * q.x + 0.7827717662 * q.y - 0.8086757660 * q.z);
}
fn from_oklab(lab: vec3f) -> vec3f {
    let l_ = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
    let m_ = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
    let s_ = lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z;
    let l3 = l_ * l_ * l_;
    let m3 = m_ * m_ * m_;
    let s3 = s_ * s_ * s_;
    return vec3f(
        4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
        -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
        -0.0041960863 * l3 - 0.7034186147 * m3 + 1.7076147010 * s3);
}
// a hue-curve row: 0.5 is no change (a sample this close to it is 0.5)
fn curve_mid(x: f32, row: i32) -> f32 {
    let v = curve_at(x, row);
    return select(v, 0.5, abs(v - 0.5) < 0.0001);
}
// Hue vs Hue / Sat / Lum, Lum vs Sat, Sat vs Sat in OKLCh (colour/grade/secondaries/hue.ts mirrors it)
fn hue_curves(c: vec3f) -> vec3f {
    let lab = to_oklab(spow3(c, 2.2));
    let chroma = length(lab.yz);
    let h = fract(atan2(lab.z, lab.y) / 6.28318530718 + 1.0);
    let w = smoothstep(0.0, 0.04, chroma);
    let hh = curve_mid(h, 4);
    let hs = curve_mid(h, 5);
    let hl = curve_mid(h, 6);
    let ls = curve_mid(lab.x, 7);
    let ss = curve_mid(clamp(chroma / ${n.CHROMA_FULL}, 0.0, 1.0), 8);
    let h2 = (h + (hh - 0.5)) * 6.28318530718;
    let c2 = chroma * (1.0 + (2.0 * hs - 1.0) * w) * (2.0 * ls) * (2.0 * ss);
    let l2 = lab.x * (1.0 + (hl - 0.5) * w);
    return spow3(from_oklab(vec3f(l2, c2 * cos(h2), c2 * sin(h2))), 1.0 / 2.2);
}
fn lut_at(r: i32, g: i32, b: i32, size: i32) -> vec3f {
    return textureLoad(aux1_tex, vec2i(b * size + r, g), 0).rgb;
}
// tetrahedral interpolation (OpenColorIO Lut3DOpGPU.cpp, BSD-3-Clause)
fn lut_tetra(c: vec3f, sizef: f32) -> vec3f {
    let size = i32(sizef + 0.5);
    let n = sizef - 1.0;
    let p = clamp(c, vec3f(0.0), vec3f(1.0)) * n;
    let base = min(floor(p), vec3f(n - 1.0));
    let f = p - base;
    let r0 = i32(base.x);
    let g0 = i32(base.y);
    let b0 = i32(base.z);
    let c000 = lut_at(r0, g0, b0, size);
    let c111 = lut_at(r0 + 1, g0 + 1, b0 + 1, size);
    var acc = vec3f(0.0);
    if (f.x > f.y) {
        if (f.y > f.z) {
            acc = (1.0 - f.x) * c000 + (f.x - f.y) * lut_at(r0 + 1, g0, b0, size) + (f.y - f.z) * lut_at(r0 + 1, g0 + 1, b0, size) + f.z * c111;
        } else if (f.x > f.z) {
            acc = (1.0 - f.x) * c000 + (f.x - f.z) * lut_at(r0 + 1, g0, b0, size) + (f.z - f.y) * lut_at(r0 + 1, g0, b0 + 1, size) + f.y * c111;
        } else {
            acc = (1.0 - f.z) * c000 + (f.z - f.x) * lut_at(r0, g0, b0 + 1, size) + (f.x - f.y) * lut_at(r0 + 1, g0, b0 + 1, size) + f.y * c111;
        }
    } else {
        if (f.z > f.y) {
            acc = (1.0 - f.z) * c000 + (f.z - f.y) * lut_at(r0, g0, b0 + 1, size) + (f.y - f.x) * lut_at(r0, g0 + 1, b0 + 1, size) + f.x * c111;
        } else if (f.z > f.x) {
            acc = (1.0 - f.y) * c000 + (f.y - f.z) * lut_at(r0, g0 + 1, b0, size) + (f.z - f.x) * lut_at(r0, g0 + 1, b0 + 1, size) + f.x * c111;
        } else {
            acc = (1.0 - f.y) * c000 + (f.y - f.x) * lut_at(r0, g0 + 1, b0, size) + (f.x - f.z) * lut_at(r0 + 1, g0 + 1, b0, size) + f.z * c111;
        }
    }
    return acc;
}
fn effect(uv: vec2f) -> vec4f {
    let flags = u32(P5().z + 0.5);
    // keyed: the picture is the node's input (orig), the key the matte made from it (src)
    let keyed = (flags & ${r.FLAG_KEYED}u) != 0u;
    var picture = src(uv);
    var key = 1.0;
    if (keyed) {
        key = picture.r;
        picture = orig(uv);
    }
    // white balance, then OCIO video-style offset (+ lift), slope about black, gamma
    var c = picture.rgb * P0().xyz;
    c = c + P1().xyz;
    c = c * P2().xyz;
    c = sign(c) * pow(abs(c), P3().xyz);
    // contrast about the pivot
    c = (c - vec3f(P1().w)) * P0().w + vec3f(P1().w);
    // shadows / highlights
    let y0 = luma(clamp(c, vec3f(0.0), vec3f(1.0)));
    c = c + vec3f(P4().y * 0.35 * (1.0 - y0) * (1.0 - y0) + P4().z * 0.35 * y0 * y0);
    // master curve, then R, G, B
    if ((flags & ${t.FLAG_CURVES}u) != 0u) {
        c = vec3f(curve_at(c.r, 0), curve_at(c.g, 0), curve_at(c.b, 0));
        c = vec3f(curve_at(c.r, 1), curve_at(c.g, 2), curve_at(c.b, 3));
    }
    if ((flags & ${t.FLAG_HUE}u) != 0u) {
        c = rotate_hue(c, P3().w);
    }
    if ((flags & ${r.FLAG_HUE_CURVES}u) != 0u) {
        c = hue_curves(c);
    }
    // saturation (ASC CDL), vibrance
    var y = luma(c);
    c = vec3f(y) + P2().w * (c - vec3f(y));
    y = luma(c);
    let spread = clamp(max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)), 0.0, 1.0);
    c = mix(vec3f(y), c, 1.0 + P4().x * (1.0 - spread));
    if ((flags & ${t.FLAG_LUT}u) != 0u) {
        let cc = clamp(c, vec3f(0.0), vec3f(1.0));
        c = mix(cc, lut_tetra(cc, P5().y), P5().x);
    }
    c = clamp(c, vec3f(0.0), vec3f(1.0));
    var outc = mix(picture.rgb, c, P4().w * key);
    // preview-only views of the key (never in an export: the player injects them, colour/grade/secondaries/view.ts)
    if (keyed && P5().w > 0.5) {
        if (P5().w < 1.5) {
            return vec4f(vec3f(key), picture.a);
        }
        return vec4f(mix(vec3f(0.5), outc, key), picture.a);
    }
    // triangular dither of \xb1\xbd code value before the 8-bit write (seeded per pixel and frame: the same in export)
    let px = uv * fx.resolution;
    let d = (hash12(px + vec2f(fx.frame * 7.31, 0.0)) + hash12(px.yx + vec2f(13.7, fx.frame * 3.17)) - 1.0) * (0.5 / 255.0);
    outc = clamp(outc + vec3f(d), vec3f(0.0), vec3f(1.0));
    return vec4f(outc, picture.a);
}`,p="studio.grade.matte",v=[{id:d,wgsl:h},{id:p,wgsl:`
fn band(v: f32, lo: f32, hi: f32, s: f32) -> f32 {
    var k = 1.0;
    if (lo > 0.0) { k = k * smoothstep(lo - s, lo, v); }
    if (hi < 1.0) { k = k * (1.0 - smoothstep(hi, hi + s, v)); }
    return k;
}
fn effect(uv: vec2f) -> vec4f {
    let c = clamp(src(uv).rgb, vec3f(0.0), vec3f(1.0));
    var k = 1.0;
    if (P0().x > 0.5) {
        let mx = max(c.r, max(c.g, c.b));
        let mn = min(c.r, min(c.g, c.b));
        let d = mx - mn;
        var hue = 0.0;
        if (d > 0.000001) {
            if (mx == c.r) {
                hue = (c.g - c.b) / d;
                if (hue < 0.0) { hue = hue + 6.0; }
            } else if (mx == c.g) {
                hue = (c.b - c.r) / d + 2.0;
            } else {
                hue = (c.r - c.g) / d + 4.0;
            }
            hue = hue * 60.0;
        }
        let sat = select(0.0, d / mx, mx > 0.000001);
        if (P0().z < 360.0) {
            let dd = abs((((hue - P0().y) % 360.0) + 540.0) % 360.0 - 180.0);
            k = 1.0 - smoothstep(P0().z * 0.5, P0().z * 0.5 + P0().w, dd);
        }
        k = k * band(sat, P1().x, P1().y, P1().z) * band(luma(c), P2().x, P2().y, P2().z);
        k = clamp((k - P3().x) / max(0.0001, P3().y - P3().x), 0.0, 1.0);
        if (P1().w > 0.5) { k = 1.0 - k; }
    }
    if (P2().w > 0.5) { k = k * aux0(uv).r; }
    return vec4f(k, k, k, 1.0);
}`}];for(let e of v)(0,c.defineShaderSource)(e);(0,f.registerAuxTextureProvider)(e=>{let t=(0,a.curvesStrip)(e);return t?{kind:"rendered",id:e,contentHash:e,width:t.width,height:t.height,draw:e=>e.putImageData(new ImageData(t.pixels,t.width,t.height),0,0)}:null});let g=[{value:"none",label:"None"},...s.LOOKS.map(e=>({value:e.id,label:e.name})),{value:"custom",label:"Imported LUT"}];function y(e){let t="string"==typeof e.lut?e.lut:"none";return"none"===t?null:"custom"===t?"string"==typeof e.lutData&&e.lutData?(0,s.customLutTextureId)(e.lutData):null:(0,s.lookTextureId)(t)}let b={contrast:"Contrast",pivot:"Pivot",saturation:"Saturation",hue:"Hue",temperature:"Temperature",tint:"Tint",vibrance:"Vibrance",shadows:"Shadows",highlights:"Highlights",mix:"Mix",lutMix:"LUT strength"},w=[...t.WHEEL_IDS.flatMap(e=>t.CHANNELS.map(a=>(0,m.numberParam)((0,t.wheelParam)(e,a),`${e} ${a}`,t.WHEEL_SPEC[e].neutral,t.WHEEL_SPEC[e].min,t.WHEEL_SPEC[e].max,t.WHEEL_SPEC[e].step))),...Object.entries(t.NODE_NUMBERS).map(([e,[t,a,r,n]])=>(0,m.numberParam)(e,b[e]??e,t,a,r,n)),...a.CURVE_KEYS.map(e=>({key:e,label:e,type:"text",default:o.IDENTITY_CURVE})),{key:"lut",label:"LUTs",type:"select",default:"none",options:g},...r.SECONDARY_PARAMS],x={primaries:[...t.WHEEL_IDS.flatMap(e=>t.CHANNELS.map(a=>(0,t.wheelParam)(e,a))),...Object.keys(t.NODE_NUMBERS).filter(e=>"lutMix"!==e)],curves:[...a.CURVE_KEYS],lut:["lut","lutData","lutName","lutMix"],...r.SECONDARY_GROUP_KEYS},M=Object.fromEntries(w.map(e=>[e.key,e.default])),k=["primaries","curves","hueCurves","lut"];function S(e,n){return"curves"===e?(0,a.curvesNeutral)(n):"hueCurves"===e?(0,a.hueCurvesNeutral)(n):"qualifier"===e?!(0,r.qualifierOn)(n):"windows"===e?0===(0,i.parseWindows)(n).length:"lut"===e?null===y(n):x.primaries.every(e=>1e-6>Math.abs((0,t.nodeNumber)(n,e)-t.NODE_NUMBER_DEFAULTS[e]))}e.s(["GRADE_EFFECT_TYPE",0,d,"GRADE_GROUP_KEYS",0,x,"gradeEffect",0,{type:d,name:"Grade node",keywords:["grade","grading","lift","gamma","gain","offset","curves","цветокоррекция"],category:"Color",hidden:!0,params:w,shaders:v,validateResources:function(e){if(0>=(0,t.nodeNumber)(e,"mix")||"custom"!==("string"==typeof e.lut?e.lut:"none"))return[];let a="string"==typeof e.lutName&&e.lutName.trim()?` \xab${e.lutName.trim()}\xbb`:"";return"string"!=typeof e.lutData||0===e.lutData.trim().length?[{resource:"custom-lut",reason:"missing-lut-data",message:`Custom LUT${a} in Grade is missing its LUT data. Re-import the .cube file or set LUT to None.`}]:null===(0,s.customLutTextureId)(e.lutData)?[{resource:"custom-lut",reason:"corrupt-lut-data",message:`Custom LUT${a} in Grade has damaged or invalid LUT data. Re-import the .cube file or set LUT to None.`}]:[]},renderer:{passes:[],buildPasses:function(e){let n=e.effectParams,o=(0,i.windowsTextureId)(n),c=(0,r.qualifierOn)(n)||null!==o,f=c?(0,r.viewOf)(n):r.VIEW_OFF;if((0>=(0,t.nodeNumber)(n,"mix")||k.every(e=>S(e,n)))&&f===r.VIEW_OFF)return[];let m=(0,a.curvesTextureId)(n),h=y(n),v=h?[m??null,h]:m?[m]:[],g={u_time:e.time?.time??0,u_progress:e.time?.progress??0,u_frame:e.time?.frame??0},b=(0,t.gradeUniforms)(n,{curves:!(0,a.curvesNeutral)(n),lut:null!==h,lutSize:u.LUT_SIZE});b[22]=b[22]|((0,a.hueCurvesNeutral)(n)?0:r.FLAG_HUE_CURVES)|(c?r.FLAG_KEYED:0),b[23]=f;let w={shader:d,uniforms:{...g,u_params:b},...v.length>0?{textures:v}:{}};if(h&&"custom"===n.lut&&"string"==typeof n.lutData&&n.lutData.length>0&&(0,s.attachCustomLutPayload)(w,h,n.lutData),!c)return[w];let x={shader:p,uniforms:{...g,u_params:(0,r.matteUniforms)(n,null!==o)},...o?{textures:[o]}:{}},M=(0,r.qNumber)(n,"qBlur")/1e3*e.height;return[x,...(0,l.buildGaussianBlurPasses)({sigmaX:M,sigmaY:M}),w]}}},"gradeLutTextureId",0,y,"isGradeGroupNeutral",0,S,"resetGrade",0,function(e){return{...M,..."string"==typeof e.label?{label:e.label}:{}}}])},369284,e=>{"use strict";var t=e.i(419549);let a=`
fn PX() -> f32 { return fx.resolution.x / 1920.0; }
fn sobel(uv: vec2f, r: vec2f) -> f32 {
    let tl = luma(src(uv + vec2f(-r.x, -r.y)).rgb);
    let t = luma(src(uv + vec2f(0.0, -r.y)).rgb);
    let tr = luma(src(uv + vec2f(r.x, -r.y)).rgb);
    let l = luma(src(uv + vec2f(-r.x, 0.0)).rgb);
    let rr = luma(src(uv + vec2f(r.x, 0.0)).rgb);
    let bl = luma(src(uv + vec2f(-r.x, r.y)).rgb);
    let b = luma(src(uv + vec2f(0.0, r.y)).rgb);
    let br = luma(src(uv + vec2f(r.x, r.y)).rgb);
    let gx = -tl - 2.0 * l - bl + tr + 2.0 * rr + br;
    let gy = -tl - 2.0 * t - tr + bl + 2.0 * b + br;
    return length(vec2f(gx, gy));
}
fn disk_blur(uv: vec2f, radius: vec2f) -> vec4f {
    var acc = vec4f(0.0);
    for (var n = 0; n < 16; n++) {
        let f = f32(n);
        let ang = f * 2.39996323;
        let rad = sqrt((f + 0.5) / 16.0);
        acc += src(uv + vec2f(cos(ang), sin(ang)) * rad * radius);
    }
    return acc / 16.0;
}
fn grain_at(uv: vec2f, seed: f32) -> f32 {
    return hash12(floor(uv * fx.resolution / max(1.0, 1.5 * PX())) + vec2f(seed * 17.13, seed * 31.71)) - 0.5;
}
fn overlay(base: vec3f, blend: vec3f) -> vec3f {
    return select(vec3f(1.0) - 2.0 * (vec3f(1.0) - base) * (vec3f(1.0) - blend), 2.0 * base * blend, base < vec3f(0.5));
}
`,r=e=>`${a}${e}`,n="Film",i="Graphic",l="Distort",o="Camera",s="Color",u="Style",c=[(0,t.defineShaderEffect)({type:"kadr.effect.blackWhite",name:"Black & White",keywords:["mono","bw","grayscale","чб"],category:s,params:[(0,t.numberParam)("red","Red",.3,-1,2,.01),(0,t.numberParam)("green","Green",.59,-1,2,.01),(0,t.numberParam)("blue","Blue",.11,-1,2,.01),(0,t.numberParam)("contrast","Contrast",1,.5,2,.01),(0,t.numberParam)("toneAmount","Tone",0,0,1,.01),{key:"toneColor",label:"Tone color",type:"color",default:"#dbb885"}],wgsl:r(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    var y = dot(c.rgb, P0().xyz);
    y = clamp((y - 0.5) * P0().w + 0.5, 0.0, 1.0);
    let tone = P1().yzw / max(luma(P1().yzw), 0.001) * y;
    return vec4f(clamp(mix(vec3f(y), tone, P1().x), vec3f(0.0), vec3f(1.0)), c.a);
}`),pack:({p:e})=>[(0,t.num)(e,"red",.3),(0,t.num)(e,"green",.59),(0,t.num)(e,"blue",.11),(0,t.num)(e,"contrast",1),(0,t.num)(e,"toneAmount",0),...(0,t.rgb)(e,"toneColor",[.86,.72,.52])]}),(0,t.defineShaderEffect)({type:"kadr.effect.duotone",name:"Duotone",keywords:["duotone","two tone","gradient map"],category:i,params:[{key:"shadows",label:"Shadows",type:"color",default:"#1f0d59"},{key:"highlights",label:"Highlights",type:"color",default:"#ff8c59"}],wgsl:r(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    return vec4f(mix(P0().xyz, P1().xyz, luma(c.rgb)), c.a);
}`),pack:({p:e})=>[...(0,t.rgb)(e,"shadows",[.12,.05,.35]),0,...(0,t.rgb)(e,"highlights",[1,.55,.35])]}),(0,t.defineShaderEffect)({type:"kadr.effect.posterize",name:"Posterize",keywords:["posterize","levels","pop art"],category:i,params:[(0,t.numberParam)("levels","Levels",6,2,30,1)],wgsl:r(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let l = max(P0().x, 2.0);
    return vec4f(floor(c.rgb * l + 0.5) / l, c.a);
}`),pack:({p:e})=>[(0,t.num)(e,"levels",6)]}),(0,t.defineShaderEffect)({type:"kadr.effect.halftone",name:"Halftone",keywords:["halftone","dots","print","cmyk"],category:i,params:[(0,t.numberParam)("size","Dot size, px",8,2,40,.5),{key:"cmyk",label:"CMYK colour",type:"boolean",default:!0}],wgsl:r(`
fn dot_cov(uv: vec2f, angle: f32, size: f32, channel: i32, cmyk: bool) -> f32 {
    let px = uv * fx.resolution;
    let p = rotate2(px, angle);
    let cell = (floor(p / size) + vec2f(0.5)) * size;
    let center = rotate2(cell, -angle) / fx.resolution;
    let s = src(center).rgb;
    var v = 1.0 - luma(s);
    if (cmyk) {
        let k = 1.0 - max(s.r, max(s.g, s.b));
        let d = max(1.0 - k, 0.001);
        if (channel == 0) { v = (1.0 - s.r - k) / d; }
        if (channel == 1) { v = (1.0 - s.g - k) / d; }
        if (channel == 2) { v = (1.0 - s.b - k) / d; }
        if (channel == 3) { v = k; }
    }
    let r = sqrt(clamp(v, 0.0, 1.0)) * size * 0.72;
    return 1.0 - smoothstep(r - 0.8, r + 0.8, length(p - cell));
}
fn effect(uv: vec2f) -> vec4f {
    let a = src(uv).a;
    let size = max(2.0, P0().x * PX());
    if (P0().y < 0.5) {
        let k = dot_cov(uv, 0.785398, size, 4, false);
        return vec4f(vec3f(1.0 - k), a);
    }
    let cc = dot_cov(uv, 0.261799, size, 0, true);
    let mm = dot_cov(uv, 1.308997, size, 1, true);
    let yy = dot_cov(uv, 0.0, size, 2, true);
    let kk = dot_cov(uv, 0.785398, size, 3, true);
    return vec4f((1.0 - kk) * vec3f(1.0 - cc, 1.0 - mm, 1.0 - yy), a);
}`),pack:({p:e})=>[(0,t.num)(e,"size",8),(0,t.bool)(e,"cmyk")||void 0===e.cmyk?1:0]}),(0,t.defineShaderEffect)({type:"kadr.effect.comic",name:"Comic",keywords:["comic","cartoon","ink"],category:i,params:[(0,t.numberParam)("ink","Ink",1,0,2,.05)],wgsl:r(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let e = sobel(uv, texel() * 1.5 * PX());
    let ink = 1.0 - smoothstep(0.15, 0.45, e * P0().x);
    let y = luma(c.rgb);
    let sat = mix(vec3f(y), c.rgb, 1.5);
    let poster = floor(clamp(sat, vec3f(0.0), vec3f(1.0)) * 4.0 + 0.5) / 4.0;
    return vec4f(poster * ink, c.a);
}`),pack:({p:e})=>[(0,t.num)(e,"ink",1)]}),(0,t.defineShaderEffect)({type:"kadr.effect.neon",name:"Neon Edges",keywords:["neon","edges","glow","outline"],category:i,params:[{key:"color",label:"Color",type:"color",default:"#33e6ff"},(0,t.numberParam)("glow","Glow",.8,0,2,.05),(0,t.numberParam)("darken","Darken",.7,0,1,.05)],wgsl:r(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let r = texel() * PX();
    let e = clamp(sobel(uv, r) * 3.0, 0.0, 1.0);
    var halo = 0.0;
    for (var n = 0; n < 4; n++) {
        let ang = f32(n) * 1.5707963 + 0.785398;
        halo += clamp(sobel(uv + vec2f(cos(ang), sin(ang)) * r * 8.0, r) * 3.0, 0.0, 1.0);
    }
    let edge = clamp(e + halo * 0.25 * P1().x, 0.0, 1.0);
    let dark = c.rgb * exp2(-3.0 * P1().y);
    return vec4f(clamp(dark + P0().xyz * edge * (1.0 + P1().x), vec3f(0.0), vec3f(1.0)), c.a);
}`),pack:({p:e})=>[...(0,t.rgb)(e,"color",[.2,.9,1]),0,(0,t.num)(e,"glow",.8),(0,t.num)(e,"darken",.7)]}),(0,t.defineShaderEffect)({type:"kadr.effect.filmLook",name:"Film Look",keywords:["film","halation","cinematic","kodak"],category:n,params:[(0,t.numberParam)("halation","Halation",.5,0,1,.01),(0,t.numberParam)("grain","Grain",.35,0,1,.01)],wgsl:r(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let glow = disk_blur(uv, texel() * 18.0 * PX());
    let hi = clamp((glow.rgb - vec3f(0.55)) * 2.2, vec3f(0.0), vec3f(1.0));
    let halo = vec3f(luma(hi)) * vec3f(1.0, 0.35, 0.2) * P0().x;
    var o = vec3f(1.0) - (vec3f(1.0) - c.rgb) * (vec3f(1.0) - halo);
    o = (o - vec3f(0.5)) * 0.94 + vec3f(0.5);
    o = mix(vec3f(luma(o)), o, 0.92) * vec3f(1.03, 1.0, 0.96);
    let g = grain_at(uv, fx.frame) * 0.18 * P0().y + 0.5;
    o = mix(o, overlay(clamp(o, vec3f(0.0), vec3f(1.0)), vec3f(g)), 0.9);
    return vec4f(clamp(o, vec3f(0.0), vec3f(1.0)), c.a);
}`),pack:({p:e})=>[(0,t.num)(e,"halation",.5),(0,t.num)(e,"grain",.35)]}),(0,t.defineShaderEffect)({type:"kadr.effect.oldFilm",name:"Old Film",keywords:["old film","sepia","scratches","vintage"],category:n,params:[(0,t.numberParam)("age","Age",.7,0,1,.01)],wgsl:r(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let age = P0().x;
    let y = luma(c.rgb);
    let sepia = vec3f(y * 1.07, y * 0.74, y * 0.43) + vec3f(0.08, 0.04, 0.0);
    var o = mix(c.rgb, sepia, 0.8 * age);
    o = o * exp2((hash11(fx.frame * 1.31) - 0.5) * 0.3 * age);
    let a = aspect();
    let d = length((uv - vec2f(0.5)) * vec2f(a, 1.0)) / length(vec2f(a, 1.0));
    o = o * (1.0 - smoothstep(0.25, 0.75, d) * 0.85 * age);
    let col = floor(uv.x * fx.resolution.x / max(1.0, 2.0 * PX()));
    let scratch = step(0.997, hash11(col * 3.7 + floor(fx.frame / 2.0) * 11.0)) * (0.5 + 0.5 * hash11(uv.y * 40.0 + fx.frame));
    o = vec3f(1.0) - (vec3f(1.0) - o) * (1.0 - scratch * 0.35 * age);
    let g = grain_at(uv, fx.frame) * 0.15 * age + 0.5;
    o = overlay(clamp(o, vec3f(0.0), vec3f(1.0)), vec3f(g));
    return vec4f(clamp(o, vec3f(0.0), vec3f(1.0)), c.a);
}`),pack:({p:e})=>[(0,t.num)(e,"age",.7)]}),(0,t.defineShaderEffect)({type:"kadr.effect.letterbox",name:"Cinematic Bars",keywords:["letterbox","bars","cinema","2.39"],category:n,params:[{key:"ratio",label:"Ratio",type:"select",default:"2.39",options:[{value:"2.39",label:"2.39:1"},{value:"2.0",label:"2:1"},{value:"1.85",label:"1.85:1"},{value:"1.33",label:"4:3"}]}],wgsl:r(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let ratio = P0().x;
    let a = aspect();
    var bar = 0.0;
    if (a < ratio) {
        let h = (1.0 - a / ratio) / 2.0;
        bar = step(uv.y, h) + step(1.0 - h, uv.y);
    } else {
        let wd = (1.0 - ratio / a) / 2.0;
        bar = step(uv.x, wd) + step(1.0 - wd, uv.x);
    }
    return select(c, vec4f(0.0, 0.0, 0.0, 1.0), bar > 0.5);
}`),pack:({p:e})=>[Number.parseFloat(String(e.ratio??"2.39"))||2.39]}),(0,t.defineShaderEffect)({type:"kadr.effect.kaleidoscope",name:"Kaleidoscope",keywords:["kaleidoscope","mirror","psychedelic"],category:l,params:[(0,t.numberParam)("count","Segments",6,2,24,1),(0,t.numberParam)("angle","Angle, °",0,0,360,1)],wgsl:r(`
fn effect(uv: vec2f) -> vec4f {
    let a = aspect();
    let p = (uv - vec2f(0.5)) * vec2f(a, 1.0);
    let seg = 6.2831853 / max(P0().x, 2.0);
    var ang = atan2(p.y, p.x) - P0().y;
    ang = ang - floor(ang / seg) * seg;
    ang = abs(ang - seg * 0.5) + P0().y;
    let q = vec2f(cos(ang), sin(ang)) * length(p);
    let suv = q / vec2f(a, 1.0) + vec2f(0.5);
    return src(vec2f(1.0) - abs(fract(suv * 0.5) * 2.0 - vec2f(1.0)));
}`),pack:({p:e})=>[(0,t.num)(e,"count",6),(0,t.num)(e,"angle",0)*Math.PI/180]}),(0,t.defineShaderEffect)({type:"kadr.effect.mirror",name:"Mirror",keywords:["mirror","symmetry","reflect"],category:l,params:[{key:"axis",label:"Axis",type:"select",default:"vertical",options:[{value:"vertical",label:"Left → right"},{value:"horizontal",label:"Top → bottom"}]}],wgsl:r(`
fn effect(uv: vec2f) -> vec4f {
    var q = uv;
    if (P0().x < 0.5) { if (q.x > 0.5) { q.x = 1.0 - q.x; } } else { if (q.y > 0.5) { q.y = 1.0 - q.y; } }
    return src(q);
}`),pack:({p:e})=>[+("horizontal"===e.axis)]}),(0,t.defineShaderEffect)({type:"kadr.effect.tiltShift",name:"Tilt-Shift",keywords:["tilt shift","miniature","toy"],category:"Lens",params:[(0,t.numberParam)("radius","Blur, px",14,0,60,.5),(0,t.numberParam)("center","Center",.5,0,1,.01),(0,t.numberParam)("band","Sharp band",.18,.02,.8,.01)],wgsl:r(`
fn effect(uv: vec2f) -> vec4f {
    let half = P0().z * 0.5;
    let m = smoothstep(half, half * 3.0, abs(uv.y - P0().y));
    let c = disk_blur(uv, texel() * P0().x * PX() * m * 1.6);
    let y = luma(c.rgb);
    return vec4f(clamp(mix(vec3f(y), c.rgb, 1.2), vec3f(0.0), vec3f(1.0)), c.a);
}`),pack:({p:e})=>[(0,t.num)(e,"radius",14),(0,t.num)(e,"center",.5),(0,t.num)(e,"band",.18)]}),(0,t.defineShaderEffect)({type:"kadr.effect.nightVision",name:"Night Vision",keywords:["night vision","green","spy"],category:o,params:[(0,t.numberParam)("noise","Noise",.25,0,1,.01)],wgsl:r(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    var o = vec3f(0.2, 1.0, 0.3) * luma(c.rgb) * exp2(0.6);
    let n = max(grain_at(uv, fx.frame) + 0.5, 0.0) * P0().x;
    o = vec3f(1.0) - (vec3f(1.0) - o) * (vec3f(1.0) - vec3f(n * 0.2, n, n * 0.3));
    let a = aspect();
    let d = length((uv - vec2f(0.5)) * vec2f(a, 1.0)) / length(vec2f(a, 1.0));
    o = o * (1.0 - smoothstep(0.2, 0.62, d));
    return vec4f(clamp(o, vec3f(0.0), vec3f(1.0)), c.a);
}`),pack:({p:e})=>[(0,t.num)(e,"noise",.25)]}),(0,t.defineShaderEffect)({type:"kadr.effect.thermal",name:"Thermal",keywords:["thermal","heat","infrared"],category:o,params:[],wgsl:r(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let t = clamp(luma(c.rgb), 0.0, 1.0) * 4.0;
    let i = floor(min(t, 3.999));
    let f = t - i;
    var a = vec3f(0.0, 0.0, 0.0);
    var b = vec3f(0.1, 0.0, 0.8);
    if (i > 0.5) { a = vec3f(0.1, 0.0, 0.8); b = vec3f(0.85, 0.0, 0.6); }
    if (i > 1.5) { a = vec3f(0.85, 0.0, 0.6); b = vec3f(1.0, 0.45, 0.0); }
    if (i > 2.5) { a = vec3f(1.0, 0.45, 0.0); b = vec3f(1.0, 1.0, 0.6); }
    return vec4f(mix(a, b, f), c.a);
}`),pack:()=>[0]}),(0,t.defineShaderEffect)({type:"kadr.effect.glow",name:"Glow",keywords:["glow","bloom","dreamy","soft"],category:"Light",params:[(0,t.numberParam)("intensity","Intensity",.6,0,2,.01),(0,t.numberParam)("radius","Radius, px",20,0,120,1)],wgsl:r(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let b = disk_blur(uv, texel() * P0().y * PX() * 1.5);
    let bright = clamp((b.rgb - vec3f(0.6)) * 2.5, vec3f(0.0), vec3f(1.0)) * P0().x;
    return vec4f(vec3f(1.0) - (vec3f(1.0) - c.rgb) * (vec3f(1.0) - clamp(bright, vec3f(0.0), vec3f(1.0))), c.a);
}`),pack:({p:e})=>[(0,t.num)(e,"intensity",.6),(0,t.num)(e,"radius",20)]}),(0,t.defineShaderEffect)({type:"kadr.effect.mosaic",name:"Mosaic",keywords:["mosaic","pixelate","censor","blur face"],category:u,params:[(0,t.numberParam)("cellSize","Cell, px",24,2,200,1)],wgsl:r(`
fn effect(uv: vec2f) -> vec4f {
    let cell = max(2.0, P0().x * PX()) * texel();
    let base = floor(uv / cell) * cell;
    var acc = vec4f(0.0);
    acc += src(base + cell * vec2f(0.25, 0.25));
    acc += src(base + cell * vec2f(0.75, 0.25));
    acc += src(base + cell * vec2f(0.25, 0.75));
    acc += src(base + cell * vec2f(0.75, 0.75));
    return acc / 4.0;
}`),pack:({p:e})=>[(0,t.num)(e,"cellSize",24)]}),(0,t.defineShaderEffect)({type:"kadr.effect.chromaKey",name:"Chroma Key",keywords:["chroma key","green screen","keying","хромакей"],category:"Keying",params:[{key:"keyColor",label:"Key color",type:"color",default:"#1acc40"},(0,t.numberParam)("tolerance","Tolerance",.3,0,1,.01),(0,t.numberParam)("softness","Softness",.2,0,1,.01),(0,t.numberParam)("spill","Spill",.6,0,1,.01),{key:"matte",label:"Show matte",type:"boolean",default:!1}],wgsl:r(`
fn cbcr(c: vec3f) -> vec2f {
    let y = dot(c, vec3f(0.2126, 0.7152, 0.0722));
    return vec2f((c.b - y) / 1.8556, (c.r - y) / 1.5748);
}
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let key = P0().xyz;
    let d = distance(cbcr(c.rgb), cbcr(key)) * 2.0;
    let tol = P1().x * 0.5;
    let alpha = smoothstep(tol, tol + max(P1().y * 0.5, 0.001), d);
    // spill: pull the key hue out of the remaining edge pixels
    var o = c.rgb;
    let kmax = max(key.r, max(key.g, key.b));
    if (key.g >= kmax) { o.g = mix(o.g, min(o.g, (o.r + o.b) * 0.5), P1().z * (1.0 - alpha * 0.5)); }
    if (key.b >= kmax && key.g < kmax) { o.b = mix(o.b, min(o.b, (o.r + o.g) * 0.5), P1().z * (1.0 - alpha * 0.5)); }
    if (P1().w > 0.5) { return vec4f(vec3f(alpha * c.a), 1.0); }
    return vec4f(o, c.a * alpha);
}`),pack:({p:e})=>[...(0,t.rgb)(e,"keyColor",[.1,.8,.25]),0,(0,t.num)(e,"tolerance",.3),(0,t.num)(e,"softness",.2),(0,t.num)(e,"spill",.6),(0,t.bool)(e,"matte")]}),(0,t.defineShaderEffect)({type:"kadr.effect.denoise",name:"Denoise",keywords:["denoise","noise reduction","clean","smooth skin"],category:u,params:[(0,t.numberParam)("level","Level",.02,0,.1,.001)],wgsl:r(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let sr = max(P0().x * 4.0, 0.0001);
    var acc = vec3f(0.0);
    var wsum = 0.0;
    for (var y = -2; y <= 2; y++) {
        for (var x = -2; x <= 2; x++) {
            let o = vec2f(f32(x), f32(y));
            let s = src(uv + o * texel() * PX()).rgb;
            let d = s - c.rgb;
            let wgt = exp(-dot(o, o) / 4.5) * exp(-dot(d, d) / (2.0 * sr * sr));
            acc += s * wgt;
            wsum += wgt;
        }
    }
    return vec4f(acc / wsum, c.a);
}`),pack:({p:e})=>[(0,t.num)(e,"level",.02)]}),(0,t.defineShaderEffect)({type:"kadr.effect.colorWheels",name:"Color Wheels",keywords:["color wheels","lift gamma gain","grade","tint"],category:s,thumbnailParams:{shadowsTintX:-.7,shadowsTintY:-.5,highsTintX:.8,highsTintY:.3,mids:.05},params:[(0,t.numberParam)("shadowsTintX","Shadows tint X",0,-1,1,.01),(0,t.numberParam)("shadowsTintY","Shadows tint Y",0,-1,1,.01),(0,t.numberParam)("shadows","Shadows level",0,-.5,.5,.01),(0,t.numberParam)("midsTintX","Midtones tint X",0,-1,1,.01),(0,t.numberParam)("midsTintY","Midtones tint Y",0,-1,1,.01),(0,t.numberParam)("mids","Midtones level",0,-.5,.5,.01),(0,t.numberParam)("highsTintX","Highlights tint X",0,-1,1,.01),(0,t.numberParam)("highsTintY","Highlights tint Y",0,-1,1,.01),(0,t.numberParam)("highs","Highlights level",0,-.5,.5,.01)],wgsl:r(`
fn wheel(v: vec2f) -> vec3f {
    // atan2(0, 0) is NaN on some GPUs: a centred wheel is no tint
    if (length(v) < 0.00001) { return vec3f(0.0); }
    let a = atan2(v.y, v.x);
    let r = min(1.0, length(v)) * 0.25;
    return vec3f(cos(a), cos(a - 2.094), cos(a + 2.094)) * r;
}
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let st = wheel(P0().xy);
    let mt = wheel(P1().xy);
    let ht = wheel(P2().xy);
    let sl = P0().z;
    let ml = P1().z;
    let hl = P2().z;
    let y = luma(c.rgb);
    let ws = max(0.0, 1.0 - y * 2.0);
    let wh = max(0.0, y * 2.0 - 1.0);
    let wm = 1.0 - ws - wh;
    var v = c.rgb + (st + vec3f(sl)) * ws + (ht + vec3f(hl)) * wh;
    let gamma = exp2(-(mt + vec3f(ml)) * 2.0);
    v = v + (pow(max(v, vec3f(0.0)), gamma) - v) * wm;
    return vec4f(clamp(v, vec3f(0.0), vec3f(1.0)), c.a);
}`),pack:({p:e})=>[(0,t.num)(e,"shadowsTintX",0),(0,t.num)(e,"shadowsTintY",0),(0,t.num)(e,"shadows",0),0,(0,t.num)(e,"midsTintX",0),(0,t.num)(e,"midsTintY",0),(0,t.num)(e,"mids",0),0,(0,t.num)(e,"highsTintX",0),(0,t.num)(e,"highsTintY",0),(0,t.num)(e,"highs",0)]}),(0,t.defineShaderEffect)({type:"kadr.effect.mask",name:"Shape Mask",keywords:["mask","shape","ellipse","vignette mask"],category:u,params:[{key:"shape",label:"Shape",type:"select",default:"ellipse",options:[{value:"ellipse",label:"Ellipse"},{value:"rectangle",label:"Rectangle"},{value:"linear",label:"Linear"},{value:"mirror",label:"Band"}]},(0,t.numberParam)("x","Center X",.5,0,1,.01),(0,t.numberParam)("y","Center Y",.5,0,1,.01),(0,t.numberParam)("width","Width",.6,.01,2,.01),(0,t.numberParam)("height","Height",.6,.01,2,.01),(0,t.numberParam)("rotation","Rotation, °",0,-180,180,1),(0,t.numberParam)("feather","Feather",.05,0,.5,.005),{key:"invert",label:"Invert",type:"boolean",default:!1}],wgsl:r(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let res = fx.resolution;
    // Kadr's y axis points up
    let center = vec2f(P0().y, 1.0 - P0().z) * res;
    let size = vec2f(P0().w, P1().x) * res;
    let p = rotate2(uv * res - center, P1().y);
    let shape = P0().x;
    var sd = 0.0;
    if (shape < 0.5) {
        let r = min(size.x, size.y) * 0.5;
        sd = (length(p / (size * 0.5)) - 1.0) * r;
    } else if (shape < 1.5) {
        let q = abs(p) - size * 0.5;
        sd = max(q.x, q.y);
    } else if (shape < 2.5) {
        sd = -p.y;
    } else {
        sd = abs(p.y) - size.y * 0.5;
    }
    let f = max(0.75, P1().z * min(res.x, res.y) * 1.5);
    var m = 1.0 - smoothstep(-f, f, sd);
    if (P1().w > 0.5) { m = 1.0 - m; }
    return vec4f(c.rgb, c.a * m);
}`),pack:({p:e})=>[Math.max(0,["ellipse","rectangle","linear","mirror"].indexOf(String(e.shape??"ellipse"))),(0,t.num)(e,"x",.5),(0,t.num)(e,"y",.5),(0,t.num)(e,"width",.6),(0,t.num)(e,"height",.6),(0,t.num)(e,"rotation",0)*Math.PI/180,(0,t.num)(e,"feather",.05),(0,t.bool)(e,"invert")]})];e.s(["kadrEffects",0,c])},236466,e=>{"use strict";var t=e.i(419549);let a=`
// Patterns in a fixed 1080-line frame: the preview renders smaller than the export (scanlines, grain, dots,
// pixels and edges had another size there).
fn pe_res() -> vec2f { return vec2f(1080.0 * aspect(), 1080.0); }
fn pe_px() -> vec2f { return vec2f(1.0) / pe_res(); }
fn pe_m1(x: f32) -> f32 { let t = fract(x * 0.5) * 2.0; return select(t, 2.0 - t, t > 1.0); }
fn pe_mirror(uv: vec2f) -> vec2f { return vec2f(pe_m1(uv.x), pe_m1(uv.y)); }
fn S(uv: vec2f) -> vec4f { return src(pe_mirror(uv)); }
fn pe_noise(p: vec2f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2f(1.0, 0.0)), u.x), mix(hash12(i + vec2f(0.0, 1.0)), hash12(i + vec2f(1.0, 1.0)), u.x), u.y);
}
fn pe_fbm(p: vec2f) -> f32 {
    var s = 0.0;
    var a = 0.5;
    var q = p;
    for (var i = 0; i < 4; i++) {
        s += a * pe_noise(q);
        q = q * 2.03 + vec2f(1.7, 9.2);
        a *= 0.5;
    }
    return s;
}
fn pe_centered(uv: vec2f) -> vec2f { return (uv - vec2f(0.5)) * vec2f(aspect(), 1.0); }
fn pe_scale(uv: vec2f, c: vec2f, s: f32) -> vec2f {
    let a = aspect();
    return c + ((uv - c) * vec2f(a, 1.0) / max(s, 0.0001)) / vec2f(a, 1.0);
}
fn pe_rot(uv: vec2f, ang: f32) -> vec2f {
    let a = aspect();
    let q = rotate2((uv - vec2f(0.5)) * vec2f(a, 1.0), -ang);
    return q / vec2f(a, 1.0) + vec2f(0.5);
}
fn pe_screen(a: vec3f, b: vec3f) -> vec3f { return vec3f(1.0) - (vec3f(1.0) - clamp(a, vec3f(0.0), vec3f(1.0))) * (vec3f(1.0) - clamp(b, vec3f(0.0), vec3f(1.0))); }
fn pe_hsv(h: f32, s: f32, v: f32) -> vec3f {
    let k = vec3f(1.0, 2.0 / 3.0, 1.0 / 3.0);
    let p = abs(fract(vec3f(h) + k) * 6.0 - vec3f(3.0));
    return v * mix(vec3f(1.0), clamp(p - vec3f(1.0), vec3f(0.0), vec3f(1.0)), s);
}
fn pe_hue_rotate(c: vec3f, a: f32) -> vec3f {
    let k = vec3f(0.57735);
    let ca = cos(a);
    return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca);
}
fn pe_bright(uv: vec2f, th: f32) -> vec3f { let c = S(uv).rgb; return max(c - vec3f(th), vec3f(0.0)) / max(1.0 - th, 0.01); }
fn pe_disc(i: i32, n: i32) -> vec2f {
    let ang = f32(i) * 2.3998;
    let r = sqrt((f32(i) + 0.5) / f32(n));
    return vec2f(cos(ang) / aspect(), sin(ang)) * r;
}
fn pe_edge(uv: vec2f) -> f32 {
    let px = pe_px();
    let l = luma(S(uv - vec2f(px.x, 0.0)).rgb);
    let r = luma(S(uv + vec2f(px.x, 0.0)).rgb);
    let u = luma(S(uv - vec2f(0.0, px.y)).rgb);
    let d = luma(S(uv + vec2f(0.0, px.y)).rgb);
    return length(vec2f(r - l, d - u));
}
`,r=e=>`${a}${e}`,n={shake:r(`
fn effect(uv: vec2f) -> vec4f {
    let amp = P0().x;
    let freq = P0().y;
    let rot = radians(P0().z);
    let zoom = P0().w;
    let mode = P1().x;
    let t = fx.time;
    let env = select(1.0, exp(-t * P1().y), P1().y > 0.0);
    var off = vec2f(0.0);
    var ang = 0.0;
    var kick = 0.0;
    if (mode < 0.5) {
        off = vec2f(vnoise(t * freq), vnoise(t * freq + 17.3)) * amp;
        ang = vnoise(t * freq * 0.7 + 5.1) * rot;
    } else if (mode < 1.5) {
        kick = exp(-fract(t * freq) * 7.0);
        off = vec2f(vnoise(t * 31.0), vnoise(t * 31.0 + 3.0)) * amp * kick;
        ang = vnoise(t * 23.0) * rot * kick;
    } else if (mode < 2.5) {
        off = vec2f(sin(t * freq * 6.2831853) * amp * 0.35, -abs(sin(t * freq * 3.14159265)) * amp);
        ang = sin(t * freq * 6.2831853) * rot;
    } else {
        let st = floor(t * freq);
        off = (vec2f(hash11(st), hash11(st + 9.1)) - vec2f(0.5)) * 2.0 * amp;
        ang = (hash11(st + 4.2) - 0.5) * 2.0 * rot;
    }
    let s = 1.0 + zoom + kick * zoom * 2.0 + amp * 1.2;
    return S(pe_scale(pe_rot(uv - off * env, ang * env), vec2f(0.5), s));
}`),pulse:r(`
fn effect(uv: vec2f) -> vec4f {
    let amt = P0().x;
    let rate = P0().y;
    let mode = P0().z;
    let t = fx.time;
    var k = 0.0;
    if (mode < 0.5) { k = exp(-fract(t * rate) * 6.0); }
    else if (mode < 1.5) { k = 0.5 - 0.5 * cos(t * rate * 6.2831853); }
    else if (mode < 2.5) { k = ease_in_out_sine(fx.progress); }
    else { k = abs(sin(t * rate * 3.14159265)); }
    let s = 1.0 + amt * k;
    var acc = vec4f(0.0);
    for (var i = 0; i < 8; i++) {
        acc += S(pe_scale(uv, vec2f(0.5), s * (1.0 - P0().w * amt * k * f32(i) / 7.0 * 0.3)));
    }
    return acc / 8.0;
}`),blur:r(`
fn effect(uv: vec2f) -> vec4f {
    let amt = P0().x;
    let mode = P0().y;
    var acc = vec4f(0.0);
    if (mode < 0.5) {
        for (var i = 0; i < 16; i++) { acc += S(pe_scale(uv, vec2f(0.5), 1.0 + amt * 0.25 * f32(i) / 15.0)); }
        return acc / 16.0;
    }
    if (mode < 1.5) {
        for (var i = 0; i < 16; i++) { acc += S(pe_rot(uv, (f32(i) / 15.0 - 0.5) * amt * 0.3)); }
        return acc / 16.0;
    }
    if (mode < 2.5) {
        let a = radians(P0().z);
        let d = vec2f(cos(a), sin(a)) * amt * 0.06;
        for (var i = 0; i < 16; i++) { acc += S(uv + d * (f32(i) / 15.0 - 0.5)); }
        return acc / 16.0;
    }
    if (mode < 3.5) {
        let band = max(P1().x, 0.01);
        let k = smoothstep(band, band + 0.25, abs(uv.y - P0().w)) * amt;
        for (var i = 0; i < 16; i++) { acc += S(uv + pe_disc(i, 16) * 0.014 * k); }
        let col = acc / 16.0;
        let y = luma(col.rgb);
        return vec4f(mix(vec3f(y), col.rgb, 1.0 + 0.35 * amt), col.a);
    }
    if (mode < 4.5) {
        let base = S(uv);
        for (var i = 0; i < 16; i++) { acc += S(uv + pe_disc(i, 16) * 0.025); }
        let soft = acc / 16.0;
        return vec4f(mix(base.rgb, pe_screen(base.rgb, soft.rgb * 0.75), amt), base.a);
    }
    for (var i = 0; i < 24; i++) { acc += S(uv + pe_disc(i, 24) * 0.022 * amt); }
    return acc / 24.0;
}`),glow:r(`
fn effect(uv: vec2f) -> vec4f {
    let amt = P0().x;
    let th = P0().y;
    let mode = P0().z;
    let size = P0().w;
    let base = S(uv);
    var g = vec3f(0.0);
    if (mode < 0.5) {
        for (var i = 0; i < 24; i++) { g += pe_bright(uv + pe_disc(i, 24) * 0.045 * size, th); }
        return vec4f(pe_screen(base.rgb, g / 24.0 * 2.0 * amt), base.a);
    }
    if (mode < 1.5) {
        let e = clamp(pe_edge(uv) * 6.0, 0.0, 1.0);
        var halo = 0.0;
        for (var i = 0; i < 12; i++) { halo += pe_edge(uv + pe_disc(i, 12) * 0.008 * size); }
        let lit = (e * 1.4 + clamp(halo / 12.0 * 7.0, 0.0, 1.0) * 0.8) * amt;
        return vec4f(base.rgb * (1.0 - 0.55 * amt) + P2().rgb * lit, base.a);
    }
    if (mode < 2.5) {
        for (var k = 0; k < 4; k++) {
            let ang = f32(k) * 0.785398 + 0.3927;
            let d = vec2f(cos(ang) / aspect(), sin(ang));
            for (var i = 1; i < 12; i++) {
                let f = f32(i) / 12.0;
                g += (pe_bright(uv + d * f * 0.09 * size, th) + pe_bright(uv - d * f * 0.09 * size, th)) * (1.0 - f);
            }
        }
        return vec4f(pe_screen(base.rgb, g / 24.0 * 1.8 * amt), base.a);
    }
    if (mode < 3.5) {
        for (var i = 1; i < 24; i++) {
            let f = f32(i) / 24.0;
            let o = vec2f(f * 0.28 * size, 0.0);
            g += (pe_bright(uv + o, th) + pe_bright(uv - o, th)) * (1.0 - f);
        }
        return vec4f(pe_screen(base.rgb, g / 24.0 * vec3f(0.35, 0.6, 1.0) * 2.4 * amt), base.a);
    }
    for (var i = 0; i < 16; i++) { g += pe_bright(uv + pe_disc(i, 16) * 0.014 * size, th); }
    return vec4f(pe_screen(base.rgb, g / 16.0 * vec3f(1.0, 0.28, 0.1) * 1.6 * amt), base.a);
}`),chroma:r(`
fn effect(uv: vec2f) -> vec4f {
    let amt = P0().x;
    let mode = P0().y;
    let t = fx.time * P0().z;
    let a = S(uv).a;
    if (mode < 0.5) {
        let c = uv - vec2f(0.5);
        let k = amt * 0.025 * (0.3 + dot(c, c) * 3.0);
        return vec4f(S(uv + c * k).r, S(uv).g, S(uv - c * k).b, a);
    }
    if (mode < 1.5) {
        let w = amt * 0.012;
        let r = S(uv + vec2f(sin(uv.y * 28.0 + t * 4.0) * w, 0.0)).r;
        let g = S(uv + vec2f(sin(uv.y * 28.0 + t * 4.0 + 2.1) * w, 0.0)).g;
        let b = S(uv + vec2f(sin(uv.y * 28.0 + t * 4.0 + 4.2) * w, 0.0)).b;
        return vec4f(r, g, b, a);
    }
    let o = vec2f(amt * 0.018, amt * 0.006);
    let l = S(uv - o).rgb;
    let m = S(uv).rgb;
    let r2 = S(uv + o).rgb;
    let prism = vec3f(l.r, m.g, r2.b);
    return vec4f(mix(m, prism * 1.05, clamp(amt, 0.0, 1.0)), a);
}`),glitch:r(`
fn effect(uv: vec2f) -> vec4f {
    let amt = P0().x;
    let rate = max(P0().y, 0.1);
    let mode = P0().z;
    let tick = floor(fx.time * rate * 12.0);
    let burst = step(0.45, hash11(floor(fx.time * rate * 3.0) + 0.37));
    let k = amt * (0.35 + 0.65 * burst);
    if (mode < 0.5) {
        let row = floor(uv.y * 30.0);
        let on = step(0.7, hash12(vec2f(row, tick)));
        let q = uv + vec2f((hash12(vec2f(row * 1.3, tick)) - 0.5) * 0.12 * k * on, 0.0);
        let s = 0.012 * k;
        return vec4f(S(q + vec2f(s, 0.0)).r, S(q).g, S(q - vec2f(s, 0.0)).b, S(q).a);
    }
    if (mode < 1.5) {
        let cell = floor(uv * vec2f(16.0, 9.0) * max(P0().w, 0.3));
        let on = step(1.0 - 0.35 * k, hash12(cell + vec2f(tick * 0.31, tick * 0.17)));
        let off = (vec2f(hash12(cell + 4.0), hash12(cell + 8.0)) - vec2f(0.5)) * 0.15 * on;
        let c = S(uv + off);
        return vec4f(mix(c.rgb, c.gbr, on * 0.6), c.a);
    }
    if (mode < 2.5) {
        let line = floor(uv.y * 160.0);
        let band = step(0.65, pe_noise(vec2f(uv.y * 10.0, tick * 0.5)));
        let shift = (hash12(vec2f(line, tick)) - 0.5) * 0.16 * k * (0.2 + band);
        let c = S(uv + vec2f(shift, 0.0));
        let scan = 1.0 - 0.2 * k * step(0.5, fract(uv.y * 135.0));
        return vec4f(c.rgb * scan, c.a);
    }
    if (mode < 3.5) {
        let base = S(uv);
        var acc = base;
        var n = 1.0;
        for (var i = 1; i < 12; i++) {
            let q = uv - vec2f(0.0, f32(i) * 0.01 * k);
            let s = S(q);
            let w = step(0.5, hash12(floor(q * vec2f(40.0, 22.0)) + tick)) * k;
            acc += s * w;
            n += w;
        }
        return acc / n;
    }
    if (mode < 4.5) {
        let row = floor(uv.y * 60.0);
        let drop = step(1.0 - 0.25 * k, hash12(vec2f(row, tick)));
        let nz = hash12(floor(uv * vec2f(192.0, 108.0)) + tick);
        let c = S(uv + vec2f(drop * 0.05, 0.0));
        let snow = mix(c.rgb, vec3f(nz), drop * 0.8 + 0.12 * k);
        return vec4f(snow * (1.0 - 0.3 * k * step(0.92, hash11(tick))), c.a);
    }
    let base = S(uv);
    var acc = base;
    var n = 1.0;
    for (var i = 1; i < 16; i++) {
        let s = S(uv - vec2f(0.0, f32(i) * 0.008 * k));
        let w = smoothstep(0.5, 0.85, luma(s.rgb));
        acc += s * w;
        n += w;
    }
    return acc / n;
}`),vhs:r(`
fn effect(uv: vec2f) -> vec4f {
    let amt = P0().x;
    let mode = P0().w;
    let t = fx.time;
    let wob = sin(uv.y * 90.0 + t * 25.0) * 0.0015 * amt + (pe_noise(vec2f(uv.y * 40.0, t * 3.0)) - 0.5) * 0.004 * amt;
    var q = vec2f(uv.x + wob, uv.y);
    var track = 0.0;
    if (mode > 0.5 && mode < 1.5) {
        let y0 = fract(t * 0.35);
        track = exp(-pow((uv.y - y0) * 14.0, 2.0)) * amt;
        q.x += track * 0.03 * sin(uv.y * 300.0 + t * 50.0);
    }
    let bleed = P0().z * 0.006;
    let r = S(q + vec2f(bleed, 0.0)).r;
    let g = S(q).g;
    let b = S(q - vec2f(bleed, 0.0)).b;
    var col = vec3f(r, g, b);
    let y = luma(col);
    col = mix(col, vec3f(y), 0.15 * amt);
    let nz = hash12(floor(uv * vec2f(192.0, 108.0)) + floor(fx.time * 30.0)) - 0.5;
    col += vec3f(nz * P0().y * 0.18);
    col = mix(col, vec3f(hash12(uv * 900.0 + floor(fx.time * 30.0))), clamp(track, 0.0, 0.85));
    if (mode > 1.5 && mode < 2.5) {
        col = vec3f(y * 0.25, y * 1.05, y * 0.3) * 1.2 + vec3f(nz * 0.15);
    }
    if (mode > 2.5) {
        col = mix(col, col * vec3f(1.05, 1.02, 0.92), amt) * (1.0 + 0.08 * amt);
    }
    let scan = 1.0 - 0.12 * amt * step(0.5, fract(uv.y * 135.0));
    let c = pe_centered(uv);
    let vig = 1.0 - 0.35 * amt * dot(c, c);
    return vec4f(col * scan * vig, S(q).a);
}`),film:r(`
fn effect(uv: vec2f) -> vec4f {
    let amt = P0().x;
    let mode = P0().w;
    let tick = floor(fx.time * 24.0);
    var q = uv;
    if (mode > 1.5 && mode < 4.5) {
        let wv = select(0.004, 0.0015, mode > 2.5 && mode < 3.5);
        q += (vec2f(hash11(tick), hash11(tick + 3.3)) - vec2f(0.5)) * wv * amt;
    }
    let base = S(q);
    var col = base.rgb;
    if (mode > 0.5 && mode < 1.5) {
        let y = luma(col);
        col = mix(col, vec3f(y * 1.07, y * 0.9, y * 0.68), 0.8 * amt);
    }
    if (mode > 1.5 && mode < 2.5) {
        col = mix(col, col * vec3f(1.08, 1.0, 0.82), amt);
    }
    let g = (hash12(floor(uv * pe_res() / 3.0) + vec2f(tick * 1.7, tick)) - 0.5) * P0().y;
    col += vec3f(g * 0.22 * (1.2 - luma(col)));
    let dust = step(0.9975, hash12(floor(uv * pe_res() / 3.0) + tick)) * P0().z;
    let sx = hash11(tick * 1.31);
    let scratch = exp(-pow((uv.x - sx) * pe_res().x / 1.6, 2.0)) * step(0.6, hash11(tick + 2.0)) * P0().z;
    col = col - vec3f(dust * 0.75) + vec3f(scratch * 0.3);
    let flick = 1.0 + (hash11(tick + 5.0) - 0.5) * 0.12 * amt * select(0.3, 1.0, mode > 0.5);
    col *= flick;
    let c = pe_centered(uv);
    var vig = 1.0 - select(0.15, 0.55, mode > 0.5) * amt * dot(c, c);
    if (mode > 4.5) {
        let e = max(abs(uv.x - 0.5) * 2.0, abs(uv.y - 0.5) * 2.0);
        let burn = smoothstep(0.7, 1.0, e + (pe_fbm(uv * 6.0 + fx.time * 0.3) - 0.5) * 0.25);
        col = mix(col, vec3f(1.0, 0.45, 0.1) * 0.9, burn * amt * 0.8);
        vig = 1.0 - 0.3 * amt * dot(c, c);
    }
    return vec4f(col * vig, base.a);
}`),leak:r(`
fn effect(uv: vec2f) -> vec4f {
    let amt = P0().x;
    let sp = P0().y;
    let mode = P0().z;
    let t = fx.time * sp;
    let base = S(uv);
    var light = vec3f(0.0);
    if (mode < 0.5) {
        let n = pe_fbm(uv * vec2f(1.6, 1.1) + vec2f(t * 0.25, -t * 0.1));
        let m = smoothstep(0.45, 0.85, n + 0.35 * (1.0 - uv.x));
        light = P2().rgb * m * 1.3;
    } else if (mode < 1.5) {
        let d = length(pe_centered(uv) - vec2f(-0.7, -0.45));
        let m = smoothstep(1.1, 0.0, d + (pe_noise(uv * 3.0 + t) - 0.5) * 0.25);
        light = P2().rgb * m * m * 1.6;
    } else if (mode < 2.5) {
        let a = radians(P0().w);
        let x = dot(uv - vec2f(0.5), vec2f(cos(a), sin(a)));
        let pos = fract(t * 0.25) * 2.2 - 1.1;
        light = P2().rgb * (exp(-pow((x - pos) * 9.0, 2.0)) * 1.3 + exp(-pow((x - pos) * 40.0, 2.0)) * 0.8);
    } else if (mode < 3.5) {
        let f = pe_noise(vec2f(t * 6.0, 0.0));
        light = P2().rgb * smoothstep(0.35, 0.9, f) * (0.6 + 0.4 * uv.y);
    } else {
        let n = pe_fbm(uv * 1.3 + vec2f(t * 0.2, t * 0.05));
        let m = smoothstep(0.4, 0.9, n + 0.3 * uv.x);
        light = pe_hsv(fract(uv.x * 0.6 + uv.y * 0.3 + t * 0.08), 0.75, 1.0) * m * 1.2;
    }
    return vec4f(pe_screen(base.rgb, light * amt), base.a);
}`),flash:r(`
fn effect(uv: vec2f) -> vec4f {
    let amt = P0().x;
    let rate = max(P0().y, 0.1);
    let mode = P0().z;
    let t = fx.time;
    let base = S(uv);
    var k = 0.0;
    var col = P2().rgb;
    if (mode < 0.5) { k = exp(-t * rate * 6.0); }
    else if (mode < 1.5) { k = step(0.5, fract(t * rate)) * 0.85; }
    else if (mode < 2.5) { k = exp(-fract(t * rate) * 14.0) * step(fract(t * rate * 0.5), 0.5); }
    else {
        k = exp(-fract(t * rate) * 5.0);
        col = pe_hsv(fract(floor(t * rate) * 0.17), 0.7, 1.0);
    }
    return vec4f(mix(base.rgb, pe_screen(base.rgb, col), clamp(k * amt, 0.0, 1.0)), base.a);
}`),style:r(`
fn effect(uv: vec2f) -> vec4f {
    let amt = P0().x;
    let size = max(P0().y, 1.0);
    let mode = P0().z;
    let base = S(uv);
    var col = base.rgb;
    if (mode < 0.5) {
        let c = uv - vec2f(0.5);
        let q = vec2f(0.5) + c * (1.0 + dot(c, c) * 0.25 * amt);
        col = S(q).rgb;
        let px = q * pe_res() / 4.0;
        let mask = vec3f(
            0.8 + 0.2 * step(fract(px.x / 3.0), 0.34),
            0.8 + 0.2 * step(abs(fract(px.x / 3.0) - 0.5), 0.17),
            0.8 + 0.2 * step(0.66, fract(px.x / 3.0)));
        let scan = 0.75 + 0.25 * sin(px.y * 3.14159265 / 2.0);
        let edge = step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
        col = mix(base.rgb, col * mask * scan * 1.25 * edge, amt);
    } else if (mode < 1.5) {
        let cells = pe_res() / size;
        let q = (floor(uv * cells) + vec2f(0.5)) / cells;
        let c = S(q).rgb;
        let lv = max(P0().w, 2.0);
        col = mix(base.rgb, floor(c * lv + vec3f(0.5)) / lv, amt);
    } else if (mode < 2.5) {
        let a = 0.785398;
        let p = rotate2(uv * pe_res() / size, a);
        let cell = fract(p) - vec2f(0.5);
        let y = luma(S(uv).rgb);
        let dot_ = step(length(cell), sqrt(1.0 - y) * 0.62);
        col = mix(base.rgb, mix(vec3f(0.97, 0.96, 0.92), P2().rgb, dot_), amt);
    } else if (mode < 3.5) {
        let lv = max(P0().w, 2.0);
        col = mix(base.rgb, floor(base.rgb * lv + vec3f(0.5)) / lv, amt);
    } else if (mode < 4.5) {
        let y = luma(base.rgb);
        col = mix(base.rgb, mix(P2().rgb, P3().rgb, smoothstep(0.05, 0.95, y)), amt);
    } else if (mode < 5.5) {
        let y = luma(base.rgb);
        let heat = select(select(mix(vec3f(1.0, 0.0, 0.0), vec3f(1.0, 1.0, 0.0), (y - 0.66) * 3.0), mix(vec3f(0.6, 0.0, 0.8), vec3f(1.0, 0.0, 0.0), (y - 0.33) * 3.0), y < 0.66), mix(vec3f(0.0, 0.0, 0.35), vec3f(0.6, 0.0, 0.8), y * 3.0), y < 0.33);
        col = mix(base.rgb, heat, amt);
    } else if (mode < 6.5) {
        let y = luma(base.rgb);
        let nz = hash12(floor(uv * pe_res() / 2.0) + floor(fx.time * 30.0)) - 0.5;
        let c = pe_centered(uv);
        let g = vec3f(0.15, 1.0, 0.25) * (y * 1.6 + nz * 0.25) * (1.0 - 0.9 * dot(c, c));
        col = mix(base.rgb, g, amt);
    } else if (mode < 7.5) {
        let lv = 4.0;
        let p = floor(base.rgb * lv + vec3f(0.5)) / lv;
        let e = smoothstep(0.08, 0.2, pe_edge(uv));
        let cell = fract(rotate2(uv * pe_res() / 6.0, 0.4)) - vec2f(0.5);
        let dots = step(length(cell), 0.25) * step(luma(base.rgb), 0.55) * 0.12;
        col = mix(base.rgb, (p - vec3f(dots)) * (1.0 - e), amt);
    } else if (mode < 8.5) {
        let e = pe_edge(uv);
        let y = luma(base.rgb);
        let pencil = vec3f(1.0 - clamp(e * 5.0, 0.0, 1.0)) * (0.9 + 0.1 * y);
        let paper = vec3f(0.98, 0.96, 0.9);
        col = mix(base.rgb, pencil * paper, amt);
    } else if (mode < 9.5) {
        let px = pe_px();
        let e = luma(S(uv - px).rgb) - luma(S(uv + px).rgb);
        col = mix(base.rgb, vec3f(0.5 + e * 2.0), amt);
    } else {
        let y = luma(base.rgb);
        let bayer = fract(sin(dot(floor(uv * pe_res() / size), vec2f(12.9898, 78.233))) * 43758.5453);
        let on = step(bayer, y);
        col = mix(base.rgb, mix(P3().rgb, P2().rgb, on), amt);
    }
    return vec4f(col, base.a);
}`),mirror:r(`
fn effect(uv: vec2f) -> vec4f {
    let mode = P0().x;
    let n = max(P0().y, 2.0);
    var q = uv;
    if (mode < 0.5) { q = vec2f(select(uv.x, 1.0 - uv.x, uv.x > 0.5), uv.y); }
    else if (mode < 1.5) { q = vec2f(uv.x, select(uv.y, 1.0 - uv.y, uv.y > 0.5)); }
    else if (mode < 2.5) { q = vec2f(select(uv.x, 1.0 - uv.x, uv.x > 0.5), select(uv.y, 1.0 - uv.y, uv.y > 0.5)); }
    else if (mode < 3.5) {
        let c = pe_centered(uv);
        let r = length(c) / max(P0().w, 0.2);
        var a = atan2(c.y, c.x) + fx.time * P0().z;
        let seg = 6.2831853 / n;
        a = abs((a - seg * floor(a / seg)) - seg * 0.5);
        q = vec2f(cos(a), sin(a)) * r / vec2f(aspect(), 1.0) + vec2f(0.5);
    } else {
        q = fract(uv * n);
    }
    return S(q);
}`),distort:r(`
fn effect(uv: vec2f) -> vec4f {
    let amt = P0().x;
    let t = fx.time * P0().y;
    let mode = P0().z;
    let sc = max(P0().w, 0.1);
    let c = pe_centered(uv);
    let r = length(c);
    var q = uv;
    if (mode < 0.5) {
        q = c / (1.0 + amt * r * r) / vec2f(aspect(), 1.0) + vec2f(0.5);
    } else if (mode < 1.5) {
        let k = 1.0 - amt * 0.6 * smoothstep(0.5 * sc, 0.0, r);
        q = c * k / vec2f(aspect(), 1.0) + vec2f(0.5);
    } else if (mode < 2.5) {
        let k = 1.0 + amt * 0.8 * smoothstep(0.5 * sc, 0.0, r);
        q = c * k / vec2f(aspect(), 1.0) + vec2f(0.5);
    } else if (mode < 3.5) {
        let a = amt * 4.0 * smoothstep(0.6 * sc, 0.0, r) + t * 0.0;
        q = rotate2(c, a) / vec2f(aspect(), 1.0) + vec2f(0.5);
    } else if (mode < 4.5) {
        q = uv + vec2f(sin(uv.y * 12.0 / sc + t * 3.0), cos(uv.x * 10.0 / sc + t * 2.5)) * 0.012 * amt;
    } else if (mode < 5.5) {
        let w = sin(r * 40.0 / sc - t * 6.0) * 0.01 * amt;
        q = uv + normalize(c + vec2f(0.0001)) / vec2f(aspect(), 1.0) * w;
    } else if (mode < 6.5) {
        let w = vec2f(pe_fbm(uv * 3.0 / sc + vec2f(t * 0.4, 0.0)), pe_fbm(uv * 3.0 / sc + vec2f(5.2, t * 0.4))) - vec2f(0.5);
        q = uv + w * 0.06 * amt;
    } else if (mode < 7.5) {
        let cell = floor(uv * vec2f(12.0, 7.0) / sc);
        let o = (vec2f(hash12(cell), hash12(cell + 3.1)) - vec2f(0.5)) * 0.03 * amt;
        q = uv + o;
    } else {
        let w = sin(t * 6.0) * exp(-fract(t * 0.5) * 2.0);
        q = vec2f(0.5) + (uv - vec2f(0.5)) * vec2f(1.0 + 0.06 * amt * w, 1.0 - 0.06 * amt * w) + vec2f(sin(uv.y * 8.0 + t * 5.0) * 0.006 * amt, 0.0);
    }
    return S(q);
}`),frame:r(`
fn effect(uv: vec2f) -> vec4f {
    let amt = P0().x;
    let mode = P0().z;
    let base = S(uv);
    var col = base.rgb;
    let c = pe_centered(uv);
    if (mode < 0.5 || mode > 3.5) {
        let want = max(P0().y, 1.0);
        let bar = clamp((1.0 - aspect() / want) * 0.5, 0.0, 0.45) * amt;
        let inside = smoothstep(bar, bar + 0.002, uv.y) * smoothstep(bar, bar + 0.002, 1.0 - uv.y);
        col = col * inside;
        if (mode > 3.5) {
            var g = vec3f(0.0);
            for (var i = 1; i < 16; i++) {
                let f = f32(i) / 16.0;
                g += (pe_bright(uv + vec2f(f * 0.25, 0.0), 0.75) + pe_bright(uv - vec2f(f * 0.25, 0.0), 0.75)) * (1.0 - f);
            }
            col = pe_screen(col * vec3f(0.96, 0.99, 1.04), g / 16.0 * vec3f(0.3, 0.55, 1.0) * 1.6) * inside;
        }
    } else if (mode < 1.5) {
        let v = smoothstep(0.85 + P0().w * 0.4, 0.25, length(c * vec2f(0.8, 1.0)));
        col = col * mix(1.0, v, amt);
    } else if (mode < 2.5) {
        let e = length(c * vec2f(1.0 / aspect(), 1.0) * vec2f(1.0, 1.25));
        let v = 1.0 - smoothstep(0.42, 0.42 + 0.1 + P0().w * 0.3, e);
        col = col * mix(1.0, v, amt);
    } else {
        let smudge = smoothstep(0.55, 0.85, pe_fbm(uv * vec2f(4.0, 3.0) + vec2f(3.1, 1.7)));
        var lit = vec3f(0.0);
        for (var i = 0; i < 12; i++) { lit += pe_bright(uv + pe_disc(i, 12) * 0.12, 0.6); }
        col = pe_screen(col, lit / 12.0 * smudge * 2.2 * amt + vec3f(smudge * 0.05 * amt));
    }
    return vec4f(col, base.a);
}`),weather:r(`
fn effect(uv: vec2f) -> vec4f {
    let amt = P0().x;
    let t = fx.time * P0().y;
    let mode = P0().z;
    let size = max(P0().w, 0.2);
    let base = S(uv);
    var col = base.rgb;
    let a = aspect();
    if (mode < 0.5) {
        var r = 0.0;
        for (var l = 0; l < 3; l++) {
            let fl = f32(l);
            let sc = vec2f(80.0 + fl * 40.0, 6.0 + fl * 3.0) / size;
            let p = vec2f(uv.x * a + uv.y * 0.15, uv.y + t * (1.6 + fl * 0.5)) * sc;
            let cell = floor(p);
            let f = fract(p);
            let on = step(0.92, hash12(cell + fl * 7.0));
            r += on * smoothstep(0.08, 0.0, abs(f.x - 0.5)) * smoothstep(0.0, 0.5, f.y) * smoothstep(1.0, 0.5, f.y) * (0.5 + 0.2 * fl);
        }
        col = mix(col * (1.0 - 0.15 * amt), vec3f(0.85, 0.9, 1.0), clamp(r * amt, 0.0, 0.8));
    } else if (mode < 1.5) {
        var s = 0.0;
        for (var l = 0; l < 3; l++) {
            let fl = f32(l);
            let sc = (8.0 + fl * 6.0) / size;
            let p = vec2f(uv.x * a + sin(t * 0.7 + fl) * 0.1, uv.y - t * (0.12 + fl * 0.06)) * sc;
            let cell = floor(p);
            let f = fract(p) - vec2f(0.5) - (vec2f(hash12(cell), hash12(cell + 1.3)) - vec2f(0.5)) * 0.6;
            s += smoothstep(0.08 - fl * 0.015, 0.0, length(f)) * step(0.55, hash12(cell + 5.0));
        }
        col = mix(col, vec3f(1.0), clamp(s * amt, 0.0, 1.0));
    } else if (mode < 2.5) {
        var d = 0.0;
        for (var l = 0; l < 2; l++) {
            let fl = f32(l);
            let p = (vec2f(uv.x * a, uv.y) + vec2f(t * 0.02 * (fl + 1.0), -t * 0.01)) * (14.0 + fl * 10.0) / size;
            let cell = floor(p);
            let f = fract(p) - vec2f(0.5);
            d += smoothstep(0.06, 0.0, length(f)) * step(0.85, hash12(cell + fl * 3.0)) * (0.5 + 0.5 * sin(t * 2.0 + hash12(cell) * 6.0));
        }
        col = pe_screen(col, vec3f(1.0, 0.95, 0.85) * d * 0.7 * amt);
    } else if (mode < 3.5) {
        let p = vec2f(uv.x * a, uv.y) * 18.0 / size;
        let cell = floor(p);
        let f = fract(p) - vec2f(0.5);
        let on = step(0.88, hash12(cell));
        let tw = pow(0.5 + 0.5 * sin(t * 6.0 + hash12(cell + 2.0) * 30.0), 6.0);
        let star = (smoothstep(0.04, 0.0, abs(f.x)) * smoothstep(0.35, 0.0, abs(f.y)) + smoothstep(0.04, 0.0, abs(f.y)) * smoothstep(0.35, 0.0, abs(f.x))) * on * tw;
        col = pe_screen(col, vec3f(1.0, 0.95, 0.8) * star * amt * 1.5);
    } else if (mode < 4.5) {
        var b = vec3f(0.0);
        for (var i = 0; i < 18; i++) {
            let fi = f32(i);
            let cpos = vec2f(fract(hash11(fi * 3.1) + t * 0.02 * (hash11(fi) - 0.5)), fract(hash11(fi * 7.7) - t * 0.015));
            let rr = (0.03 + 0.06 * hash11(fi * 1.9)) * size;
            let dd = length((uv - cpos) * vec2f(a, 1.0));
            b += pe_hsv(hash11(fi * 4.3), 0.35, 1.0) * (1.0 - smoothstep(rr * 0.85, rr, dd)) * 0.35;
        }
        col = pe_screen(col, b * amt);
    } else {
        let f = pe_fbm(uv * vec2f(2.0, 3.0) / size + vec2f(t * 0.05, 0.0));
        let fog = smoothstep(0.2, 0.9, f + uv.y * 0.35);
        col = mix(col, vec3f(0.86, 0.88, 0.9), fog * amt * 0.7);
    }
    return vec4f(col, base.a);
}`),party:r(`
fn effect(uv: vec2f) -> vec4f {
    let amt = P0().x;
    let t = fx.time * P0().y;
    let mode = P0().z;
    let base = S(uv);
    var col = base.rgb;
    let a = aspect();
    if (mode < 0.5) {
        var l = vec3f(0.0);
        for (var i = 0; i < 6; i++) {
            let fi = f32(i);
            let cpos = vec2f(0.5 + 0.45 * sin(t * (0.6 + fi * 0.13) + fi * 2.1), 0.5 + 0.4 * cos(t * (0.5 + fi * 0.11) + fi * 1.3));
            let d = length((uv - cpos) * vec2f(a, 1.0));
            l += pe_hsv(fract(fi / 6.0 + t * 0.05), 0.8, 1.0) * smoothstep(0.32, 0.0, d);
        }
        col = col * (1.0 - 0.45 * amt) + col * l * 1.4 * amt + l * 0.15 * amt;
    } else if (mode < 1.5) {
        let k = 0.5 + 0.5 * sin(t * 6.2831853);
        col = mix(col, pe_screen(col, pe_hsv(fract(t * 0.1), 0.85, 1.0) * 0.6), k * amt);
    } else if (mode < 2.5) {
        col = mix(col, pe_hue_rotate(col, t * 1.5), amt);
    } else if (mode < 3.5) {
        var b = vec3f(0.0);
        for (var i = 0; i < 5; i++) {
            let fi = f32(i);
            let ang = sin(t * (0.7 + fi * 0.2) + fi) * 0.9 + 1.5708;
            let origin = vec2f(0.2 + fi * 0.15, 1.05);
            let dir = vec2f(cos(ang), -sin(ang));
            let rel = (uv - origin) * vec2f(a, 1.0);
            let dist = abs(rel.x * dir.y - rel.y * dir.x);
            b += pe_hsv(fract(fi * 0.21 + 0.5), 0.9, 1.0) * smoothstep(0.006, 0.0, dist) * step(0.0, dot(rel, dir));
            b += pe_hsv(fract(fi * 0.21 + 0.5), 0.9, 1.0) * smoothstep(0.04, 0.0, dist) * 0.25 * step(0.0, dot(rel, dir));
        }
        col = pe_screen(col * (1.0 - 0.3 * amt), b * amt);
    } else {
        let on = step(0.5, fract(t * 2.0));
        col = mix(col, col * pe_hsv(fract(floor(t * 2.0) * 0.23), 0.75, 1.3), on * amt);
    }
    return vec4f(col, base.a);
}`)},i="Lens",l="Camera",o="Blur",s="Light",u="Glitch",c="Retro",f="Film",m="Style",d="Distort",h="Frame",p="Weather",v="Party",g=[{id:"heartbeat",name:"Heartbeat",ru:"сердцебиение",family:"shake",category:l,base:[.004,1.2,.5,.05,1,0],strengthSlots:[0,3],speed:[1,1.2]},{id:"drunk",name:"Drunk",ru:"пьяная камера",family:"shake",category:l,base:[.02,.4,5,.06,0,0],strengthSlots:[0,2],speed:[1,.4]},{id:"bounce",name:"Bounce",ru:"прыжки",family:"shake",category:l,base:[.025,1.5,1,.04,2,0],strengthSlots:[0,2],speed:[1,1.5]},{id:"stepShake",name:"Glitch Shake",ru:"рывки",family:"shake",category:l,base:[.015,8,1.5,.03,3,0],strengthSlots:[0,2],speed:[1,8]},{id:"beatPulse",name:"Beat Pulse",ru:"пульс под бит",family:"pulse",category:l,base:[.12,2,0,.6],speed:[1,2]},{id:"breathe",name:"Breathe",ru:"дыхание",family:"pulse",category:l,base:[.05,.4,1,0],speed:[1,.4]},{id:"zoomBounce",name:"Zoom Bounce",ru:"зум-прыжок",family:"pulse",category:l,base:[.1,1.5,3,.3],speed:[1,1.5]},{id:"spinBlur",name:"Spin Blur",ru:"вращение",family:"blur",category:o,base:[1,1,0,.5]},{id:"motionBlur",name:"Motion Blur",ru:"смаз движения",family:"blur",category:o,base:[1,2,0,.5],params:[{key:"angle",label:"Angle, °",slot:2,default:0,min:0,max:180,step:1}]},{id:"softGlow",name:"Soft Glow",ru:"мягкое свечение",family:"blur",category:o,base:[.7,4,0,.5]},{id:"defocus",name:"Defocus",ru:"расфокус",family:"blur",category:o,base:[1,5,0,.5]},{id:"bloom",name:"Bloom",ru:"блум",family:"glow",category:s,base:[.8,.6,0,1]},{id:"starFilter",name:"Star Filter",ru:"звёздный фильтр",family:"glow",category:s,base:[1,.7,2,1]},{id:"anamorphicStreak",name:"Anamorphic Streak",ru:"анаморфный блик",family:"glow",category:s,base:[1,.72,3,1]},{id:"halation",name:"Halation",ru:"ореол плёнки",family:"glow",category:f,base:[.8,.6,4,1]},{id:"rgbWave",name:"RGB Wave",ru:"RGB волна",family:"chroma",category:u,base:[1,1,1],speed:[2,1]},{id:"prism",name:"Prism",ru:"призма",family:"chroma",category:s,base:[1,2,1]},{id:"digitalGlitch",name:"Digital Glitch",ru:"цифровой глитч",family:"glitch",category:u,base:[1,1,0,1],speed:[1,1]},{id:"blockGlitch",name:"Block Glitch",ru:"блоки",family:"glitch",category:u,base:[1,1,1,1],speed:[1,1]},{id:"scanTear",name:"Scan Tear",ru:"разрыв строк",family:"glitch",category:u,base:[1,1,2,1],speed:[1,1]},{id:"dataSmear",name:"Data Smear",ru:"датамош",family:"glitch",category:u,base:[1,1,3,1],speed:[1,1]},{id:"signalLoss",name:"Signal Loss",ru:"потеря сигнала",family:"glitch",category:u,base:[1,1,4,1],speed:[1,1]},{id:"pixelSort",name:"Pixel Sort",ru:"сортировка пикселей",family:"glitch",category:u,base:[1,1,5,1],speed:[1,1]},{id:"vhsPro",name:"VHS Tape",ru:"кассета VHS",family:"vhs",category:c,base:[1,1,1,0]},{id:"vhsTracking",name:"VHS Tracking",ru:"трекинг VHS",family:"vhs",category:c,base:[1,1,1,1]},{id:"nightCam",name:"Night Cam",ru:"ночная камера",family:"vhs",category:c,base:[1,1.4,.6,2]},{id:"camcorder90s",name:"Camcorder 90s",ru:"камкордер 90-х",family:"vhs",category:c,base:[.8,.8,.8,3]},{id:"crt",name:"CRT Screen",ru:"кинескоп",family:"style",category:c,base:[1,1,0,0]},{id:"pixelArt",name:"Pixel Art",ru:"пиксель-арт",family:"style",category:c,base:[1,8,1,6]},{id:"gameboy",name:"Handheld Console",ru:"консоль",family:"style",category:c,base:[1,4,10,0],color:"#9bbc0f",color2:"#0f380f"},{id:"film8mm",name:"8mm",ru:"8 мм",family:"film",category:f,base:[1,1.4,.8,2]},{id:"film16mm",name:"16mm",ru:"16 мм",family:"film",category:f,base:[1,.8,.4,3]},{id:"gateWeave",name:"Gate Weave",ru:"дрожание кадра",family:"film",category:f,base:[1,.4,0,4]},{id:"burnedEdges",name:"Burned Edges",ru:"прожжённые края",family:"film",category:f,base:[1,.6,.3,5]},{id:"leakRainbow",name:"Rainbow Leak",ru:"радужный засвет",family:"leak",category:s,base:[.8,1,4,0],speed:[1,1]},{id:"cornerBurn",name:"Corner Burn",ru:"угловой засвет",family:"leak",category:s,base:[.9,1,1,0],speed:[1,1],color:"#ff6a1a"},{id:"lightSweep",name:"Light Sweep",ru:"световая полоса",family:"leak",category:s,base:[.8,1,2,30],speed:[1,1],color:"#fff2d6"},{id:"flickerLight",name:"Flicker Light",ru:"мерцание",family:"leak",category:s,base:[.7,1,3,0],speed:[1,1],color:"#ffd7a1"},{id:"cameraFlash",name:"Camera Flash",ru:"фотовспышка",family:"flash",category:s,base:[1,1.5,2],speed:[1,1.5],color:"#ffffff"},{id:"sketch",name:"Sketch",ru:"скетч",family:"style",category:m,base:[1,1,8,0]},{id:"emboss",name:"Emboss",ru:"тиснение",family:"style",category:m,base:[1,1,9,0]},{id:"dither",name:"1-bit Dither",ru:"дизеринг",family:"style",category:m,base:[1,2,10,0],color:"#f2f2f2",color2:"#111111"},{id:"mirrorQuad",name:"Quad Mirror",ru:"четыре зеркала",family:"mirror",category:i,base:[2,2,0,1],strengthSlots:[]},{id:"tiles",name:"Tiles",ru:"плитка",family:"mirror",category:i,base:[4,2,0,1],strengthSlots:[],params:[{key:"tiles",label:"Tiles per side",slot:1,default:2,min:2,max:6,step:1}]},{id:"fisheye",name:"Fisheye",ru:"рыбий глаз",family:"distort",category:d,base:[1.2,1,0,1]},{id:"bulge",name:"Bulge",ru:"выпуклость",family:"distort",category:d,base:[1,1,1,1]},{id:"pinch",name:"Pinch",ru:"щипок",family:"distort",category:d,base:[1,1,2,1]},{id:"swirl",name:"Swirl",ru:"водоворот",family:"distort",category:d,base:[1,1,3,1]},{id:"wave",name:"Wave",ru:"волна",family:"distort",category:d,base:[1,1,4,1],speed:[1,1]},{id:"ripple",name:"Ripple",ru:"рябь",family:"distort",category:d,base:[1,1,5,1],speed:[1,1]},{id:"water",name:"Water",ru:"вода",family:"distort",category:d,base:[1,1,6,1],speed:[1,1]},{id:"glass",name:"Glass Blocks",ru:"стеклоблоки",family:"distort",category:d,base:[1,1,7,1]},{id:"jelly",name:"Jelly",ru:"желе",family:"distort",category:d,base:[1,1,8,1],speed:[1,1]},{id:"vignetteOval",name:"Vignette Oval",ru:"виньетка овал",family:"frame",category:h,base:[1,0,2,.3]},{id:"lensDirt",name:"Lens Dirt",ru:"грязь на линзе",family:"frame",category:h,base:[1,0,3,0]},{id:"anamorphicLook",name:"Anamorphic Look",ru:"анаморфот",family:"frame",category:h,base:[1,2.39,4,0]},{id:"rain",name:"Rain",ru:"дождь",family:"weather",category:p,base:[1,1,0,1],speed:[1,1]},{id:"snow",name:"Snow",ru:"снег",family:"weather",category:p,base:[1,1,1,1],speed:[1,1]},{id:"dust",name:"Floating Dust",ru:"пылинки",family:"weather",category:p,base:[1,1,2,1],speed:[1,1]},{id:"sparkles",name:"Sparkles",ru:"блёстки",family:"weather",category:p,base:[1,1,3,1],speed:[1,1]},{id:"bokehLights",name:"Bokeh Lights",ru:"боке",family:"weather",category:p,base:[1,1,4,1],speed:[1,1]},{id:"fog",name:"Fog",ru:"туман",family:"weather",category:p,base:[1,1,5,1],speed:[1,1]},{id:"disco",name:"Disco Lights",ru:"диско",family:"party",category:v,base:[1,1,0],speed:[1,1]},{id:"neonPulse",name:"Neon Pulse",ru:"неоновый пульс",family:"party",category:v,base:[.8,1,1],speed:[1,1]},{id:"colorCycle",name:"Colour Cycle",ru:"переливы цвета",family:"party",category:v,base:[1,1,2],speed:[1,1]},{id:"lasers",name:"Lasers",ru:"лазеры",family:"party",category:v,base:[1,1,3],speed:[1,1]},{id:"colorStrobe",name:"Colour Strobe",ru:"цветной строб",family:"party",category:v,base:[.8,1,4],speed:[1,1]}].map(function(e){let a=e.strengthSlots??[0],r=[];for(let n of(a.length>0&&r.push((0,t.numberParam)("strength","Strength, %",100,0,200,1)),e.speed&&r.push((0,t.numberParam)("speed","Speed",e.speed[1],.05,Math.max(10,3*e.speed[1]),.05)),e.color&&r.push({key:"color",label:"Colour",type:"color",default:e.color}),e.color2&&r.push({key:"color2",label:"Colour 2",type:"color",default:e.color2}),e.params??[]))r.push((0,t.numberParam)(n.key,n.label,n.default,n.min,n.max,n.step));return(0,t.defineShaderEffect)({type:`pro.fx.${e.id}`,name:e.name,keywords:[e.name.toLowerCase(),e.ru,e.family],category:e.category,params:r,shader:`pro.fx.family.${e.family}`,wgsl:n[e.family],pack:({p:r})=>{let n=Array(32).fill(0);e.base.forEach((e,t)=>{n[t]=e});let i=(0,t.num)(r,"strength",100)/100;for(let t of a)n[t]=e.base[t]*i;for(let a of(e.speed&&(n[e.speed[0]]=(0,t.num)(r,"speed",e.speed[1])),e.params??[]))n[a.slot]=(0,t.num)(r,a.key,a.default);if(e.color){let[e,a,i]=(0,t.rgb)(r,"color",[1,1,1]);n[8]=e,n[9]=a,n[10]=i}if(e.color2){let[e,a,i]=(0,t.rgb)(r,"color2",[0,0,0]);n[12]=e,n[13]=a,n[14]=i}return n}})});e.s(["proEffects",0,g])},885271,e=>e.a(async(t,a)=>{try{var r=e.i(566290),n=e.i(681390),i=e.i(943922),l=e.i(369284),o=e.i(236466),s=t([r]);[r]=s.then?(await s)():s;let u=[...n.studioEffects,...l.kadrEffects,...o.proEffects,r.colorEffect,i.gradeEffect];e.s(["studioEffectDefinitions",0,u]),a()}catch(e){a(e)}},!1),961725,e=>e.a(async(t,a)=>{try{var r=e.i(567157),n=e.i(971110),i=e.i(885271),l=t([r,i]);[r,i]=l.then?(await l)():l;let o=[...i.studioEffectDefinitions,n.blurEffectDefinition],s="Short-form",u=[s,"Camera","Light","Glitch","Retro","Film","Blur","Style","Distort","Frame","Weather","Party","Lens","Tools"],c={"studio.zoomPunch":{category:s},"studio.shake":{category:s},"studio.glitch":{category:s},"studio.zoomBlur":{category:s},"studio.rgbSplit":{category:s},"studio.vhs":{category:s},"studio.lightLeak":{category:s},"kadr.effect.oldFilm":{category:s},"studio.handheld":{category:"Camera"},"studio.kenBurns":{category:"Camera"},"studio.flash":{category:"Light"},"kadr.effect.glow":{category:"Light"},"studio.vignette":{category:"Light"},"studio.grain":{category:"Retro"},"kadr.effect.filmLook":{category:"Retro"},"kadr.effect.letterbox":{category:"Retro"},"kadr.effect.duotone":{category:"Style"},"kadr.effect.blackWhite":{category:"Style"},"kadr.effect.posterize":{category:"Style"},"kadr.effect.halftone":{category:"Style"},"kadr.effect.comic":{category:"Style"},"kadr.effect.neon":{category:"Style"},"kadr.effect.nightVision":{category:"Style"},"kadr.effect.thermal":{category:"Style"},"kadr.effect.kaleidoscope":{category:"Lens"},"kadr.effect.mirror":{category:"Lens"},"kadr.effect.tiltShift":{category:"Lens"},"kadr.effect.mosaic":{category:"Lens"},blur:{category:"Lens"},"studio.sharpen":{category:"Tools"},"kadr.effect.colorWheels":{hidden:!0},"kadr.effect.denoise":{hidden:!0},"kadr.effect.mask":{hidden:!0},"kadr.effect.chromaKey":{hidden:!0}};e.s(["EFFECT_CATEGORY_ORDER",0,u,"EFFECT_TRENDING",0,s,"registerDefaultEffects",0,function(){for(let e of o)r.effectsRegistry.has(e.type)||r.effectsRegistry.register({key:e.type,definition:function(e){let t=c[e.type];return t?{...e,...t}:e}(e)})}]),a()}catch(e){a(e)}},!1),603747,e=>e.a(async(t,a)=>{try{e.s(["EFFECT_TARGET_ELEMENT_TYPES",()=>v,"buildDefaultEffectInstance",()=>h,"buildEffectTimeContext",()=>d,"resolveEffectPasses",()=>f,"validateEffectResources",()=>m]);var r=e.i(99184),n=e.i(205087),i=e.i(567157),l=e.i(724978),o=e.i(11978),s=e.i(896714),u=e.i(961725),c=t([n,i,o,u]);[n,i,o,u]=c.then?(await c)():c;let p=new WeakMap;function f({definition:e,effectParams:t,width:a,height:r,time:i}){let o=e.renderer,s=t,u=p.get(e);o.staticPasses&&!u&&(u=new WeakMap,p.set(e,u));let c=u?.get(s);if(c)return(0,l.pinPassLuts)(c),c;e.params.some(e=>!(e.key in t))&&(t={...(0,n.buildDefaultParamValues)(e.params),...t});let m=o.buildPasses?.({effectParams:t,width:a,height:r,time:i})??o.passes.map(e=>({shader:e.shader,uniforms:e.uniforms({effectParams:t,width:a,height:r,time:i})}));return(0,l.pinPassLuts)(m),u?.set(s,m),m}function m({definition:e,effectParams:t}){if(!e.validateResources)return[];let a=e.params.some(e=>!(e.key in t))?{...(0,n.buildDefaultParamValues)(e.params),...t}:t;return e.validateResources(a)}function d({localTicks:e,durationTicks:t,ticksPerSecond:a,fps:r}){let n=Math.max(0,e/a),i=Math.max(0,t/a);return{time:n,duration:i,progress:i>0?Math.min(1,n/i):0,frame:Math.round(n*(r>0?r:30))}}let v=s.VISUAL_ELEMENT_TYPES;function h({effectType:e}){let t=i.effectsRegistry.get(e),a=(0,n.buildDefaultParamValues)(t.params);return{id:(0,r.generateUUID)(),type:e,params:a,enabled:!0}}a()}catch(e){a(e)}},!1),961997,e=>{"use strict";e.s(["capitalizeFirstLetter",0,function({string:e}){return e.charAt(0).toUpperCase()+e.slice(1)},"uppercase",0,function({string:e}){return e.toUpperCase()}])},799153,e=>e.a(async(t,a)=>{try{e.s(["buildEffectElement",()=>P,"buildElementFromMedia",()=>A,"buildGraphicElement",()=>_,"buildLibraryAudioElement",()=>T,"buildStickerElement",()=>E,"buildTextElement",()=>S,"canElementBeHidden",()=>b,"canElementHaveAudio",()=>p,"getElementFontFamilies",()=>I,"getElementsAtTime",()=>C,"hasElementEffects",()=>w,"hasMediaId",()=>x,"isMaskableElement",()=>g,"isRetimableElement",()=>y,"isVisualElement",()=>v,"requiresMediaId",()=>M]);var r=e.i(419619),n=e.i(11978),i=e.i(896714),l=e.i(863295),o=e.i(603747),s=e.i(567157),u=e.i(269214),c=e.i(205087),f=e.i(961997),m=e.i(221836),d=e.i(220476),h=t([r,n,l,o,s,u,c,m,d]);function p(e){return"audio"===e.type||"video"===e.type}function v(e){return i.VISUAL_ELEMENT_TYPES.includes(e.type)}function g(e){return i.MASKABLE_ELEMENT_TYPES.includes(e.type)}function y(e){return i.RETIMABLE_ELEMENT_TYPES.includes(e.type)}function b(e){return v(e)||"effect"===e.type}function w({element:e}){return v(e)&&(e.effects?.length??0)>0}function x(e){return"mediaId"in e}function M({element:e}){return"video"===e.type||"image"===e.type||"audio"===e.type&&"upload"===e.sourceType}function k({type:e}){return(0,c.buildDefaultParamValues)((0,c.getBuiltInElementParams)({type:e}))}function S({raw:e,startTime:t}){return{type:"text",name:e.name??l.DEFAULTS.text.element.name,duration:e.duration??r.DEFAULT_NEW_ELEMENT_DURATION,startTime:t,trimStart:d.ZERO_MEDIA_TIME,trimEnd:d.ZERO_MEDIA_TIME,params:{...k({type:"text"}),...e.params??{}}}}function P({effectType:e,startTime:t,duration:a}){let n=(0,o.buildDefaultEffectInstance)({effectType:e});return{type:"effect",name:s.effectsRegistry.get(e).name||(0,f.capitalizeFirstLetter)({string:n.type}),effectType:e,params:n.params,duration:a??r.DEFAULT_NEW_ELEMENT_DURATION,startTime:t,trimStart:d.ZERO_MEDIA_TIME,trimEnd:d.ZERO_MEDIA_TIME}}function E({stickerId:e,name:t,startTime:a,intrinsicWidth:n,intrinsicHeight:i}){let l=e.split(":").slice(1).pop()?.replaceAll("-"," ")??e;return{type:"sticker",name:t??l,stickerId:e,intrinsicWidth:n,intrinsicHeight:i,duration:r.DEFAULT_NEW_ELEMENT_DURATION,startTime:a,trimStart:d.ZERO_MEDIA_TIME,trimEnd:d.ZERO_MEDIA_TIME,params:k({type:"sticker"})}}function _({definitionId:e,name:t,startTime:a,params:n}){let i=(0,u.buildDefaultGraphicInstance)({definitionId:e});return{type:"graphic",name:t??(0,f.capitalizeFirstLetter)({string:i.definitionId}),definitionId:i.definitionId,params:function({base:e,overrides:t}){let a={...e};for(let[e,r]of Object.entries(t??{}))void 0!==r&&(a[e]=r);return a}({base:{...k({type:"graphic"}),...i.params},overrides:n}),duration:r.DEFAULT_NEW_ELEMENT_DURATION,startTime:a,trimStart:d.ZERO_MEDIA_TIME,trimEnd:d.ZERO_MEDIA_TIME}}function A({mediaId:e,mediaType:t,name:a,duration:r,startTime:n,buffer:i}){switch(t){case"audio":return function({mediaId:e,name:t,duration:a,startTime:r,buffer:n}){let i={type:"audio",sourceType:"upload",mediaId:e,name:t,duration:a,startTime:r,trimStart:d.ZERO_MEDIA_TIME,trimEnd:d.ZERO_MEDIA_TIME,sourceDuration:a,params:k({type:"audio"})};return n&&(i.buffer=n),i}({mediaId:e,name:a,duration:r,startTime:n,buffer:i});case"video":return function({mediaId:e,name:t,duration:a,startTime:r}){return{type:"video",mediaId:e,name:t,duration:a,startTime:r,trimStart:d.ZERO_MEDIA_TIME,trimEnd:d.ZERO_MEDIA_TIME,sourceDuration:a,isSourceAudioEnabled:!0,hidden:!1,params:k({type:"video"})}}({mediaId:e,name:a,duration:r,startTime:n});case"image":return function({mediaId:e,name:t,duration:a,startTime:r}){return{type:"image",mediaId:e,name:t,duration:a,startTime:r,trimStart:d.ZERO_MEDIA_TIME,trimEnd:d.ZERO_MEDIA_TIME,hidden:!1,params:k({type:"image"})}}({mediaId:e,name:a,duration:r,startTime:n})}}function T({sourceUrl:e,name:t,duration:a,startTime:r,buffer:n}){let i={type:"audio",sourceType:"library",sourceUrl:e,name:t,duration:a,startTime:r,trimStart:d.ZERO_MEDIA_TIME,trimEnd:d.ZERO_MEDIA_TIME,sourceDuration:a,params:k({type:"audio"})};return n&&(i.buffer=n),i}function C({tracks:e,time:t}){let a=[];for(let r of[...e.overlay,e.main,...e.audio])for(let e of r.elements){let n=e.startTime,i=e.startTime+e.duration;t>n&&t<i&&a.push({trackId:r.id,elementId:e.id})}return a}function I({tracks:e}){let t=new Set;for(let a of[...e.overlay,e.main,...e.audio])for(let e of a.elements)if("text"===e.type&&"string"==typeof e.params.fontFamily&&t.add(e.params.fontFamily),"masks"in e)for(let a of e.masks??[])"text"===a.type&&a.params.fontFamily&&t.add(a.params.fontFamily);return[...t]}[r,n,l,o,s,u,c,m,d]=h.then?(await h)():h,a()}catch(e){a(e)}},!1),939738,e=>e.a(async(t,a)=>{try{var r=e.i(553078),n=e.i(456323),i=e.i(863295),l=e.i(205087),o=e.i(848227),s=t([r,n,i,l]);function u({element:e}){return!1!==e.isSourceAudioEnabled}function c({element:e}){return!u({element:e})}function f(e,t){return"video"===e.type&&u({element:e})&&!!t&&!1!==t.hasAudio}[r,n,i,l]=s.then?(await s)():s,e.s(["buildSeparatedAudioElement",0,function({sourceElement:e}){let t=(0,l.getBuiltInElementParams)({type:"audio"}),a=new Set(t.map(({key:e})=>e)),r=Object.fromEntries(Object.entries(e.params).filter(([e])=>a.has(e)||o.AUDIO_FX.some(({id:t,param:a})=>e.startsWith(a+".")||e===(0,o.fxAppliedKey)(t)))),s={};for(let{key:a,keyframable:r}of t)!1!==r&&e.animations?.[a]&&(s[a]=e.animations[a]);return{type:"audio",sourceType:"upload",mediaId:e.mediaId,detachedFrom:e.id,name:e.name,duration:e.duration,startTime:e.startTime,trimStart:e.trimStart,trimEnd:e.trimEnd,sourceDuration:e.sourceDuration,params:{...r,volume:"number"==typeof e.params.volume?e.params.volume:i.DEFAULTS.element.volume,muted:!0===e.params.muted},retime:e.retime?{rate:e.retime.rate,maintainPitch:e.retime.maintainPitch,...e.retime.mode?{mode:e.retime.mode}:{},...e.retime.curve?{curve:{...e.retime.curve,points:e.retime.curve.points.map(e=>({...e}))}}:{}}:void 0,animations:(0,n.cloneAnimations)({animations:s,shouldRegenerateKeyframeIds:!0})}},"canExtractSourceAudio",0,f,"canToggleSourceAudio",0,function(e,t){return"video"===e.type&&c({element:e})||f(e,t)},"detachedSoundOf",0,function({video:e,tracks:t}){let a=e=>[e.trimStart,e.trimStart+e.duration*(e.retime&&e.retime.rate>0?e.retime.rate:1)],r=e=>[e.startTime,e.startTime+e.duration],n=(e,t)=>e[0]<t[1]&&e[1]>t[0],i=a(e),l=[...t.overlay,t.main].flatMap(e=>e.elements.filter(e=>"video"===e.type)),o=new Map(l.map(e=>[e.id,e])),s=t.audio.flatMap(t=>t.elements.filter(t=>"upload"===t.sourceType&&t.mediaId===e.mediaId).map(e=>({trackId:t.id,element:e}))),u=t=>l.find(i=>i.id!==e.id&&!1===i.isSourceAudioEnabled&&i.mediaId===t.mediaId&&n(a(i),a(t))&&n(r(i),r(t))),c=[],f=[];for(let{trackId:t,element:r}of s){if(!r.detachedFrom)continue;let l=o.get(r.detachedFrom),s=l?.mediaId===r.mediaId&&n(a(l),a(r));if(!(r.detachedFrom===e.id||n(a(r),i)&&!s))continue;if(l?.id===e.id&&s){c.push({trackId:t,elementId:r.id});continue}let m=u(r);m?f.push({trackId:t,elementId:r.id,to:m.id}):c.push({trackId:t,elementId:r.id})}if(c.length||f.length)return{remove:c,retag:f};let m=s.filter(({element:e})=>!e.detachedFrom&&n(a(e),i)).sort((t,a)=>Math.abs(t.element.startTime-e.startTime)-Math.abs(a.element.startTime-e.startTime))[0];return{remove:m?[{trackId:m.trackId,elementId:m.element.id}]:[],retag:[]}},"doesElementHaveEnabledAudio",0,function({element:e,mediaAsset:t}){return"audio"===e.type||!!t&&!1!==t.hasAudio&&u({element:e})},"getSourceAudioActionLabel",0,function({element:e}){return c({element:e})?"Recover audio":"Extract audio"},"isSourceAudioSeparated",0,c]),a()}catch(e){a(e)}},!1),994774,e=>{"use strict";e.s(["BASE_TIMELINE_PIXELS_PER_SECOND",0,50,"TIMELINE_ZOOM_MAX",0,100,"TIMELINE_ZOOM_MIN",0,.1])},810278,e=>e.a(async(t,a)=>{try{var r=e.i(994774),n=e.i(221836),i=e.i(220476),l=t([n,i]);function o({minZoom:e,maxZoom:t}){return Number.isFinite(e)&&e>0&&(!Number.isFinite(t)||t>e)?e:Number.isFinite(t)&&t>0?t/100:.001}[n,i]=l.then?(await l)():l,e.s(["getTimelinePaddingPx",0,function({containerWidth:e,zoomLevel:t,minZoom:a}){let n=Number.isFinite(e)&&e>0?e:0,i=Math.max(0,Math.min(1,function({zoomLevel:e,minZoom:t}){let a=r.TIMELINE_ZOOM_MAX-t;return a>0?(e-t)/a:0}({zoomLevel:t,minZoom:a}))),l=Math.min(i/.2,1);return n*(.75-.6*l)},"getTimelineZoomMin",0,function({duration:e,containerWidth:t}){let a=Number.isFinite(e)?Math.max(e/i.TICKS_PER_SECOND,1):1,n="number"==typeof t&&Number.isFinite(t)&&t>0?t:1e3,l=.25*n/(a*r.BASE_TIMELINE_PIXELS_PER_SECOND);return Math.max(1e-6,Math.min(r.TIMELINE_ZOOM_MAX,l))},"sliderToZoom",0,function({sliderPosition:e,minZoom:t,maxZoom:a=r.TIMELINE_ZOOM_MAX}){let n=Math.max(0,Math.min(1,e)),i=o({minZoom:t,maxZoom:a}),l=Number.isFinite(a)&&a>i?a:100*i;return i*(l/i)**n},"zoomToSlider",0,function({zoomLevel:e,minZoom:t,maxZoom:a=r.TIMELINE_ZOOM_MAX}){let n=o({minZoom:t,maxZoom:a}),i=Number.isFinite(a)&&a>n?a:100*n,l=Math.max(n,Math.min(i,Number.isFinite(e)?e:n));return Math.log(l/n)/Math.log(i/n)}]),a()}catch(e){a(e)}},!1),492621,e=>e.a(async(t,a)=>{try{var r=e.i(994774),n=e.i(221836),i=e.i(220476),l=t([n,i]);function o({zoomLevel:e}){return r.BASE_TIMELINE_PIXELS_PER_SECOND*e}function s({time:e,zoomLevel:t}){return e/i.TICKS_PER_SECOND*o({zoomLevel:t})}[n,i]=l.then?(await l)():l,e.s(["TIMELINE_INDICATOR_LINE_WIDTH_PX",0,2,"getCenteredLineLeft",0,function({centerPixel:e,lineWidthPx:t=2}){return e-t/2},"getTimelinePixelsPerSecond",0,o,"timelineTimeToPixels",0,s,"timelineTimeToSnappedPixels",0,function({time:e,zoomLevel:t,devicePixelRatio:a}){let r=s({time:e,zoomLevel:t});return function({pixel:e,devicePixelRatio:t}){let a=function({devicePixelRatio:e}){return"number"==typeof e&&Number.isFinite(e)&&e>0?e:Number.isFinite(window.devicePixelRatio)&&window.devicePixelRatio>0?window.devicePixelRatio:1}({devicePixelRatio:t});return Math.round(e*a)/a}({pixel:r,devicePixelRatio:a})}]),a()}catch(e){a(e)}},!1),11978,e=>e.a(async(t,a)=>{try{e.s(["calculateTotalDuration",()=>c]);var r=e.i(221836),n=e.i(220476);e.i(896714);var i=e.i(799153),l=e.i(939738),o=e.i(810278),s=e.i(492621),u=t([r,n,i,l,o,s]);function c({tracks:e}){let t=[...e.overlay,e.main,...e.audio];if(0===t.length)return n.ZERO_MEDIA_TIME;let a=n.ZERO_MEDIA_TIME;for(let e of t)for(let t of e.elements){let e=(0,n.addMediaTime)({a:t.startTime,b:t.duration});e>a&&(a=e)}return a}[r,n,i,l,o,s]=u.then?(await u)():u,a()}catch(e){a(e)}},!1),240003,e=>{"use strict";var t=e.i(420934);let a="compound.outerMix",r="timeline.compound-held",n=(e,t=0)=>"number"==typeof e&&Number.isFinite(e)?e:t,i=(e,t)=>{let a=e?.[t]?.keys;return Array.isArray(a)&&a.length>0},l=/^fx\.[a-z]+$/,o=e=>Math.max(-60,Math.min(20,e)),s=e=>Math.max(-100,Math.min(100,e));function u(e,t,a,r){let n=e?.[t];return Array.isArray(n?.keys)&&0!==n.keys.length&&n.keys.every(e=>"number"==typeof e.value&&Number.isFinite(e.value))?{...e,[t]:{...n,keys:n.keys.map(e=>({...e,value:r(e.value+a)}))}}:e}function c(e){let t=e?.[a];return Array.isArray(t)?t:[]}let f=["video","image","text","sticker","graphic"],m=e=>"string"==typeof e&&""!==e&&"none"!==e;e.s(["HELD_COMPOSITION",0,r,"OUTER_MIX",0,a,"hasCompoundPicture",0,function(e){let t=e.params,a=e.effects;return Array.isArray(a)&&a.length>0||m(t["anim.in"])||m(t["anim.out"])||m(t["anim.loop"])||!0===t["shadow.enabled"]},"hasCompoundSound",0,function(e,t){let a=e.params;return t||!0===a.muted||0!==n(a.volume)||n(a.fadeIn)>0||n(a.fadeOut)>0||c(a).length>0||!0===a.duckUnderVoice||0!==n(a.pan)||i(e.animations,"volume")||i(e.animations,"pan")||Object.keys(a).some(e=>l.test(e)&&!0===a[e])},"isTrackMuted",0,e=>"muted"in e&&!0===e.muted,"readOuterMix",0,c,"withCompoundPicture",0,function(e,a){if(!f.includes(e.type))return e;let r=e,n=a.effects;if(Array.isArray(n)&&n.length>0){let i=e.effects??[],l=new Set(i.map(e=>e.id)),o=n.filter(e=>!l.has(e.id)).map(e=>({...e,id:`${e.id}~${a.id}`}));r={...r,effects:[...i,...o]};let s=a.startTime-e.startTime,u={};for(let e of o){let r=`effects.${e.id?.slice(0,-(a.id.length+1))}.`;for(let[n,i]of Object.entries(a.animations??{}))n.startsWith(r)&&i&&(u[`effects.${e.id}.${n.slice(r.length)}`]=function(e,a){if(0===a)return e;let r=e=>({...e,keys:e.keys.map(e=>({...e,time:e.time+a}))});return(0,t.isLeafChannelData)(e)?r(e):Object.fromEntries(Object.entries(e).map(([e,a])=>[e,(0,t.isLeafChannelData)(a)?r(a):a]))}(i,s))}Object.keys(u).length>0&&(r={...r,animations:{...r.animations??{},...u}})}let i=a.params,l={...r.params},o=!1,s=e=>{for(let t of e)void 0!==i[t]&&(l[t]=i[t]);o=!0};return m(i["anim.in"])&&!m(l["anim.in"])&&e.startTime<=a.startTime+1&&s(["anim.in","anim.inDuration"]),m(i["anim.out"])&&!m(l["anim.out"])&&e.startTime+e.duration>=a.startTime+a.duration-1&&s(["anim.out","anim.outDuration"]),m(i["anim.loop"])&&!m(l["anim.loop"])&&s(["anim.loop","anim.loopDuration"]),!0===i["shadow.enabled"]&&!0!==l["shadow.enabled"]&&s(Object.keys(i).filter(e=>e.startsWith("shadow."))),o?{...r,params:l}:r},"withCompoundSound",0,function(e,t,f){if("audio"!==e.type&&"video"!==e.type&&("graphic"!==e.type||e.definitionId!==r))return e;let m=t.params,d={...e.params};(f||!0===m.muted)&&(d.muted=!0);let h=i(t.animations,"volume"),p=e.animations,v=n(m.volume);h||0===v||(d.volume=o(n(d.volume)+v),p=u(p,"volume",v,o)),!0===m.duckUnderVoice&&"yes"!==d.voiceRole&&(d.duckUnderVoice=!0);let g=n(m.pan),y=i(t.animations,"pan");if(y&&!i(e.animations,"pan")){let a=t.animations?.pan,r=n(d.pan);if(d.pan=s(r+g),a.keys.every(e=>"number"==typeof e.value&&Number.isFinite(e.value))){let n=t.startTime-e.startTime;p={...p,pan:{...a,keys:a.keys.map(e=>({...e,time:e.time+n,value:s(e.value+r)}))}}}}else y||0===g||(d.pan=s(n(d.pan)+g),p=u(p,"pan",g,s));for(let[e,t]of Object.entries(m))if(l.test(e)&&!0===t&&!0!==d[e])for(let[t,a]of(d[e]=!0,Object.entries(m)))t.startsWith(`${e}.`)&&(d[t]=a);if(n(m.fadeIn)>0||n(m.fadeOut)>0||h){let e={start:t.startTime,duration:t.duration,fadeIn:Math.max(0,n(m.fadeIn)),fadeOut:Math.max(0,n(m.fadeOut)),...h?{volume:{base:n(m.volume),animations:{volume:t.animations?.volume}}}:{}};d[a]=[...c(d),e]}let b=c(m);return b.length&&(d[a]=[...c(d),...b]),{...e,params:d,...p!==e.animations?{animations:p}:{}}}])},274819,e=>{"use strict";let t=`
self.onmessage = async (event) => {
	const { id, path, name, parts } = event.data;
	try {
		let dir = await navigator.storage.getDirectory();
		for (const segment of path) dir = await dir.getDirectoryHandle(segment, { create: true });
		const handle = await dir.getFileHandle(name, { create: true });
		const access = await handle.createSyncAccessHandle();
		try {
			await access.truncate(0);
			let at = 0;
			for (const part of parts) {
				if (part instanceof Blob) {
					const reader = part.stream().getReader();
					for (;;) {
						const { done, value } = await reader.read();
						if (done) break;
						access.write(value, { at });
						at += value.byteLength;
					}
				} else {
					const bytes =
						typeof part === "string"
							? new TextEncoder().encode(part)
							: ArrayBuffer.isView(part)
								? new Uint8Array(part.buffer, part.byteOffset, part.byteLength)
								: new Uint8Array(part);
					access.write(bytes, { at });
					at += bytes.byteLength;
				}
			}
			await access.flush();
		} finally {
			await access.close();
		}
		self.postMessage({ id, ok: true });
	} catch (error) {
		self.postMessage({ id, ok: false, name: error && error.name, message: String((error && error.message) || error) });
	}
};
`,a=null,r=0,n=new Map;async function i({handle:e,path:l,name:o,parts:s}){if("function"==typeof e.createWritable){let t=await e.createWritable();try{for(let e of s)await t.write(e);await t.close()}catch(e){try{await t.abort()}catch{}throw e}return}await new Promise((e,i)=>{let u=++r;n.set(u,{resolve:e,reject:i});try{(function(){let e;if(a)return a;let r=URL.createObjectURL(new Blob([t],{type:"text/javascript"}));try{e=new Worker(r)}finally{URL.revokeObjectURL(r)}return e.onmessage=e=>{let t=n.get(e.data.id);if(!t)return;if(n.delete(e.data.id),e.data.ok)return t.resolve();let a=Error(e.data.message||"The file could not be written");e.data.name&&(a.name=e.data.name),t.reject(a)},e.onerror=()=>{let t=Error("The file writer could not start");for(let e of n.values())e.reject(t);n.clear(),a===e&&(a=null)},a=e,e})().postMessage({id:u,path:l,name:o,parts:s})}catch(e){n.delete(u),i(e instanceof Error?e:Error(String(e)))}})}e.s(["writeOpfsFile",0,i])},956134,e=>{"use strict";var t=e.i(520200);e.s(["buildSourceWaveformSummary",0,function({sourceKey:e,buffer:t,bucketSize:a=128}){let r=Math.max(1,Math.floor(a)),n=Math.max(1,Math.ceil(t.length/r)),i=function({buffer:e,buckets:t}){let a=e.numberOfChannels,r=Array.from({length:a},(t,a)=>e.getChannelData(a));return t.map(({bucketStart:e,bucketEnd:t})=>{let n=0;for(let i=0;i<a;i++){let a=r[i];for(let r=e;r<t;r++){let e=Math.abs(a[r]??0);e>n&&(n=e)}}return n})}({buffer:t,buckets:Array.from({length:n},(e,a)=>{let n=a*r,i=Math.min(t.length,n+r);return{bucketStart:n,bucketEnd:i}})});return{sourceKey:e,sampleRate:t.sampleRate,totalSamples:t.length,bucketSize:r,amplitudes:Float32Array.from(i)}},"buildWaveformSampleBuckets",0,function({clipLeftPx:e,clipRightPx:a,barCount:r,pixelsPerSecond:n,clipDurationSec:i,sourceStartSec:l,retime:o,sampleRate:s,maxSampleExclusive:u,barStepPx:c}){return Array.from({length:r},(r,f)=>{let m=e+f*c,d=Math.min(a,m+c),h=Math.max(0,Math.min(i,m/n)),p=Math.max(h,Math.min(i,d/n));return{bucketStart:Math.max(0,Math.floor((l+(0,t.getSourceTimeAtClipTime)({clipTime:h,retime:o}))*s)),bucketEnd:Math.min(u,Math.max(0,Math.ceil((l+(0,t.getSourceTimeAtClipTime)({clipTime:p,retime:o}))*s)))}})},"buildWaveformSourceKey",0,function({kind:e,id:t}){return`${e}:${t}`},"sampleSourceWaveformSummary",0,function({summary:e,buckets:t}){return t.map(({bucketStart:t,bucketEnd:a})=>{if(a<=t)return 0;let r=Math.max(0,Math.floor(t/e.bucketSize)),n=Math.min(e.amplitudes.length,Math.max(r+1,Math.ceil(a/e.bucketSize))),i=0;for(let t=r;t<n;t++){let a=e.amplitudes[t]??0;a>i&&(i=a)}return i})}])},308692,e=>{"use strict";let t=null,a=null,r=new Set;function n(e){for(let a of(t=e,r))a()}function i(){return t?.tier??"standard"}e.s(["byTier",0,function(e){return e[i()]},"hardwareInfo",0,function(){return t},"hardwareTier",0,i,"loadHardware",0,function(){return a||(a="u"<typeof fetch?Promise.resolve(null):fetch("/api/hardware").then(e=>e.ok?e.json():null).catch(()=>null).then(e=>(n(e),e))),a},"onHardware",0,function(e){return r.add(e),()=>r.delete(e)},"rememberHardware",0,n])},415304,e=>{"use strict";var t=e.i(308692),a=e.i(963144);let r={"video.decoders":{unit:"count",base:3,standard:6,pro:8,floor:2,what:"open video decoders (3 frame canvases each)"},"video.back":{unit:"bytes",base:0x4000000,standard:0xc000000,pro:0x10000000,floor:0,what:"frames kept for playing backwards, per decoder"},thumbnails:{unit:"bytes",base:0x2000000,standard:0x4000000,pro:0x8000000,floor:0,what:"filmstrip frames"},"images.decoded":{unit:"bytes",base:0x8000000,standard:0x10000000,pro:0x20000000,floor:0,what:"decoded still image sources (estimated RGBA bytes)"},waveforms:{unit:"bytes",base:0x1000000,standard:0x4000000,pro:0x8000000,floor:0,what:"waveform peaks"},"audio.decoded":{unit:"bytes",base:0x8000000,standard:0x20000000,pro:0x40000000,floor:0,what:"whole decoded sound (retimed clips)"},"audio.prepared":{unit:"bytes",base:0x4000000,standard:0x10000000,pro:0x20000000,floor:0,what:"retimed clip sound"}},n={normal:1,background:.5,warning:.25,critical:0},i=new Set,l=new Map,o="normal",s=!1,u=0,c=0;function f(){return"normal"!==o?o:s?"background":"normal"}function m(e,a=(0,t.hardwareTier)(),i=f()){let l=r[e];return Math.max(l.floor,Math.floor(l[a]*n[i]))}function d(e){for(let t of i)try{t.shrink(e?r[t.name].floor:m(t.name))}catch{}u++,c=Date.now()}(0,a.onPressureLevel)(function(e){if("warning"===e||"critical"===e)o=e;else if("normal"===e)o="normal";else if("background"===e)s=!0;else{if("foreground"!==e)return;s=!1}"background"===e&&d(!1)}),(0,a.onMemoryPressure)(()=>d(!0)),(0,t.onHardware)(()=>d(!1));{let e=window;e.__studioMemory={...e.__studioMemory??{},table:function(){let e=new Map;for(let t of i)e.set(t.name,(e.get(t.name)??0)+t.used());return Object.keys(r).map(t=>({name:t,unit:r[t].unit,base:r[t].base,standard:r[t].standard,floor:r[t].floor,limit:m(t),used:e.get(t)??0,peak:l.get(t)??0,members:[...i].filter(e=>e.name===t).length}))},level:f,resetPeaks:function(){for(let e of(l.clear(),i))l.set(e.name,Math.max(l.get(e.name)??0,e.used()))},shrinks:()=>({shrinks:u,lastShrinkAt:c}),tier:e=>{let a=(0,t.hardwareInfo)();return(0,t.rememberHardware)({chip:a?.chip??"test",memoryGB:"base"===e?8:a?.memoryGB??16,cpuCores:a?.cpuCores??8,performanceCores:a?.performanceCores??null,gpuCores:a?.gpuCores??null,tier:e,tierFrom:"override"}),(0,t.hardwareTier)()}}}e.s(["budgetLimit",0,m,"joinBudget",0,function(e){return i.add(e),()=>i.delete(e)},"noteUse",0,function(e){let t=e.used(),a=m(e.name);t>a&&(e.shrink(a),u++);let r=e.used();r>(l.get(e.name)??0)&&l.set(e.name,r)}])},25661,e=>{"use strict";let t=e=>{if(e?.aborted)throw new DOMException("Export cancelled","AbortError")};async function a(e,a,r){t(r);let n=performance.now();for(let i=0;i<e;i+=262144){let l=Math.min(e,i+262144);a(i,l),l<e&&(0===i||performance.now()-n>=8)&&(await new Promise(e=>setTimeout(e,0)),n=performance.now()),t(r)}}async function r(e,t){let r=0;for(let n=0;n<e.numberOfChannels;n++){let i=e.getChannelData(n);await a(i.length,(e,t)=>{for(let a=e;a<t;a++){let e=Math.abs(i[a]);e>r&&(r=e)}},t)}return r}function n({audioContext:e,destination:t}){let a=e.createGain(),r=e.createDynamicsCompressor(),i=e.createGain();return r.threshold.value=-1,r.knee.value=0,r.ratio.value=20,r.attack.value=.001,r.release.value=.12,i.gain.value=.98,a.connect(r),r.connect(i),i.connect(t),{input:a}}async function i(e,t){for(let r=0;r<e.numberOfChannels;r++){let n=e.getChannelData(r);await a(n.length,(e,t)=>{for(let a=e;a<t;a++)n[a]=Math.max(-.98,Math.min(.98,n[a]))},t)}}async function l({audioBuffer:e,signal:o}){if(t(o),await r(e,o)<=.98)return e;if(e.duration>=600){let t,r,n,l;return await a(e.length,(t=Math.exp(-1/(.001*e.sampleRate)),r=Math.exp(-1/(.12*e.sampleRate)),n=Array.from({length:e.numberOfChannels},(t,a)=>e.getChannelData(a)),l=0,(e,a)=>{for(let i=e;i<a;i++){let e=0;for(let t of n){let a=Math.abs(t[i]);a>e&&(e=a)}let a=e>.8912509381337456?e/.8912509381337456:1,o=a>1?1-1/a**.95:0,s=(1-(l=o>l?t*l+(1-t)*o:r*l+(1-r)*o))*.98;for(let e of n)e[i]*=s}}),o),await i(e,o),e}let s=new OfflineAudioContext(e.numberOfChannels,Math.max(1,e.length),e.sampleRate),u=s.createBufferSource();u.buffer=e;let{input:c}=n({audioContext:s,destination:s.destination});u.connect(c),u.start(0);let f=await s.startRendering();return t(o),await i(f,o),f}e.s(["applyAudioMasteringToBuffer",0,l,"createAudioMasteringChain",0,n])},837270,e=>{"use strict";let t=["audio","video"];e.s(["getMediaTypeFromFile",0,({file:e})=>{let{type:t}=e;return t.startsWith("image/")?"image":t.startsWith("video/")?"video":t.startsWith("audio/")?"audio":null},"mediaSupportsAudio",0,function({media:e}){return!!e&&t.includes(e.type)}])},786419,e=>{"use strict";var t=e.i(835059),a=e.i(520200);function r({channelData:e,position:t}){if(t<=0)return e[0]??0;let a=Math.floor(t),n=Math.min(e.length-1,a+1);if(a>=e.length)return 0;let i=t-a;return e[a]*(1-i)+e[n]*i}async function n({audioContext:e,sourceBuffer:i,trimStart:l,clipDuration:o,retime:s,maintainPitch:u=!1}){let c=e.sampleRate,f=(0,t.clampRetimeRate)({rate:s?.rate??1});return u&&(0,a.getRetimeCurveTable)(s)||(0,t.shouldMaintainPitch)({rate:f,maintainPitch:u})&&Math.abs(f-1)>1e-6?function({audioContext:e,sourceBuffer:t,trimStart:n,clipDuration:i,retime:l,targetSampleRate:o}){let s=t.sampleRate,u=Math.max(1,Math.min(2,t.numberOfChannels)),c=s>64e3?4096:2048,f=c/2,m=c/4,d=Math.max(1,Math.ceil(i*s)),h=Array.from({length:u},(e,a)=>t.getChannelData(Math.min(a,t.numberOfChannels-1))),p=h[0].length,v=Math.floor(p/4),g=new Float32Array(v);for(let e=0;e<v;e++){let t=0;for(let a=0;a<4;a++)for(let r=0;r<u;r++)t+=h[r][4*e+a];g[e]=t/(4*u)}let y=new Float32Array(c);for(let e=0;e<c;e++)y[e]=.5-.5*Math.cos(2*Math.PI*e/c);let b=Array.from({length:u},()=>new Float32Array(d+c)),w=new Float32Array(d+c),x=c/2/4,M=-1;for(let e=0;e<d;e+=f){let t=(e+c/2)/s,r=Math.round((n+(0,a.getSourceTimeAtClipTime)({clipTime:t,retime:l,duration:i}))*s-c/2),o=r;if(M>=0){let e=Math.floor((M+f)/4),t=0,a=-1/0;for(let n=-m/4;n<=m/4;n++){let i=Math.floor(r/4)+n;if(i<0||i+x>=v||e<0||e+x>=v)continue;let l=0,o=1e-9;for(let t=0;t<x;t++){let a=g[i+t];l+=g[e+t]*a,o+=a*a}let s=l/Math.sqrt(o);s>a&&(a=s,t=n)}o=r+4*t}for(let t=0;t<u;t++){let a=h[t],r=b[t];for(let t=0;t<c;t++){let n=o+t;n>=0&&n<p&&(r[e+t]+=y[t]*a[n])}}for(let t=0;t<c;t++)w[e+t]+=y[t];M=o}for(let e=0;e<u;e++){let t=b[e];for(let e=0;e<d;e++)t[e]=w[e]>.001?t[e]/Math.max(w[e],.5):0}let k=Math.max(1,Math.ceil(i*o)),S=e.createBuffer(u,k,o);for(let e=0;e<u;e++){let t=S.getChannelData(e);if(o===s){t.set(b[e].subarray(0,k));continue}let a=s/o;for(let n=0;n<k;n++)t[n]=r({channelData:b[e],position:n*a})}return S}({audioContext:e,sourceBuffer:i,trimStart:l,clipDuration:o,retime:s,targetSampleRate:c}):function({audioContext:e,sourceBuffer:t,trimStart:n,clipDuration:i,targetSampleRate:l,retime:o}){let s=Math.max(1,Math.ceil(i*l)),u=Math.max(1,Math.min(2,t.numberOfChannels)),c=e.createBuffer(u,s,l);for(let e=0;e<u;e++){let u=t.getChannelData(Math.min(e,t.numberOfChannels-1)),f=c.getChannelData(e);for(let e=0;e<s;e++){let s=e/l,c=n+(0,a.getSourceTimeAtClipTime)({clipTime:s,retime:o,duration:i});f[e]=r({channelData:u,position:c*t.sampleRate})}}return c}({audioContext:e,sourceBuffer:i,trimStart:l,clipDuration:o,targetSampleRate:c,retime:s})}e.s(["renderRetimedBuffer",0,n])},803840,e=>{"use strict";var t=e.i(485589),a=e.i(212968);let r=[96e3,88200,64e3,48e3,44100,32e3,24e3,22050,16e3,12e3,11025,8e3,7350];function n(e){let t=()=>{let t=r.indexOf(e.sampleRate),a=e.numberOfChannels;return t<0||a<1||a>8?null:{profile:1,frequencyIndex:t,channelConfig:8===a?7:a}},a=e.description;if(!a)return t();let n=ArrayBuffer.isView(a)?new Uint8Array(a.buffer,a.byteOffset,a.byteLength):new Uint8Array(a);if(n.length<2)return t();let i=n[0]>>3,l=(7&n[0])<<1|n[1]>>7,o=n[1]>>3&15;if(31===i||l>=r.length)return t();if((5===i||29===i)&&(i=2),i<1||i>4)return null;if(0===o){let t=e.numberOfChannels;if(t<1||t>8)return null;o=8===t?7:t}return{profile:i-1,frequencyIndex:l,channelConfig:o}}let i=e=>e.length>7&&255===e[0]&&(246&e[1])==240;function l(){return"u"<typeof AudioDecoder&&"u">typeof OfflineAudioContext}class o extends a.CustomAudioDecoder{fields=null;context=null;queue=[];lead=null;static supports(e,t){return"aac"===e&&l()&&null!==n(t)}init(){this.fields=n(this.config),this.context=new OfflineAudioContext(Math.min(2,Math.max(1,this.config.numberOfChannels)),1,this.config.sampleRate)}async decode(e){let t=this.queue[this.queue.length-1]??this.lead;t&&Math.abs(e.timestamp-(t.timestamp+t.duration))>Math.max(t.duration,.001)/2&&(await this.run(),this.lead=null),this.queue.push(e),this.queue.length>=48&&await this.run()}async flush(){await this.run(),this.lead=null}close(){this.queue=[],this.lead=null,this.context=null}async run(){let e,a=this.queue,r=this.context,n=this.fields;if(0===a.length||!r||!n)return;this.queue=[];let l=this.lead?[this.lead]:[];this.lead=a[a.length-1];let o=function(e,t){let a=0;for(let t of e)a+=i(t)?t.length:t.length+7;let r=new Uint8Array(a),n=0;for(let a of e){if(!i(a)){let e=a.length+7;r[n]=255,r[n+1]=241,r[n+2]=t.profile<<6|t.frequencyIndex<<2|t.channelConfig>>2,r[n+3]=(3&t.channelConfig)<<6|e>>11,r[n+4]=e>>3&255,r[n+5]=(7&e)<<5|31,r[n+6]=252,n+=7}r.set(a,n),n+=a.length}return r.buffer}([...l,...a].map(e=>e.data),n);try{e=await new Promise((e,t)=>{r.decodeAudioData(o,e,t)})}catch{let e=Math.round(a.reduce((e,t)=>e+t.duration,0)*this.config.sampleRate);if(e>0){let r=Math.max(1,this.config.numberOfChannels);this.onSample(new t.AudioSample({data:new Float32Array(e*r),format:"f32-planar",numberOfChannels:r,sampleRate:this.config.sampleRate,timestamp:a[0].timestamp}))}return}let s=Math.round(e.length/(l.length+a.length)*l.length),u=e.length-s;if(u<=0)return;let c=e.numberOfChannels,f=new Float32Array(u*c);for(let t=0;t<c;t++)f.set(e.getChannelData(t).subarray(s),t*u);this.onSample(new t.AudioSample({data:f,format:"f32-planar",numberOfChannels:c,sampleRate:e.sampleRate,timestamp:a[0].timestamp}))}}let s=!1;l()&&(s=!0,(0,a.registerDecoder)(o)),e.s([])},109786,e=>{"use strict";async function t(e,t){let a=null,r=0,i=t.from;for await(let{buffer:l,timestamp:o}of e){if(!a){let e=l.sampleRate,n=Math.round((o-t.base)*e)/e;i=Math.min(n,t.from),a=t.context.createBuffer(Math.min(t.maxChannels,l.numberOfChannels),Math.ceil((t.to-i+1)*e),e),r=Math.round((n-i)*e)}let e=Math.round((o-t.base-i)*a.sampleRate),s=!Number.isFinite(e)||1>=Math.abs(e-r)?r:e,u=Math.max(0,r-s);if(u>=l.length)continue;let c=Math.max(r,s),f=Math.min(l.length-u,a.length-c);if(f<=0)break;for(let e=0;e<a.numberOfChannels;e++){let t=2===a.numberOfChannels&&e<2?n(l,e):l.getChannelData(Math.min(e,l.numberOfChannels-1));a.copyToChannel(t.subarray(u,u+f),e,c)}r=c+f}return a?{buffer:a,from:i,written:r}:null}async function a(e){for await(let{timestamp:t}of e)return t;return 0}let r=Math.SQRT1_2;function n(e,t){let a=i(e,t);if(1===a.length)return a[0][0];let r=new Float32Array(e.length);for(let[e,t]of a)for(let a=0;a<r.length;a++)r[a]+=t*e[a];return r}function i(e,t){let a=e.numberOfChannels;return 6!==a?[[e.getChannelData(Math.min(t,a-1)),1]]:[[e.getChannelData(t),1],[e.getChannelData(2),r],[e.getChannelData(4+t),r]]}e.s(["gatherChunks",0,t,"stereoChannel",0,n,"stereoSources",0,i,"trackBase",0,a])},883500,e=>{"use strict";var t=e.i(517940),a=e.i(903548),r=e.i(485589),n=e.i(335419),i=e.i(836310),l=e.i(109786);let o=()=>new Promise(e=>setTimeout(e,0));async function s(e,t,r,n){if("aac"!==e.codec||"u"<typeof AudioDecoder)return!1;let i=new a.EncodedPacketSink(e),l=await i.getPacket(t-.05,{metadataOnly:!0}),s=0;for await(let a of i.packets(l??void 0,void 0,{metadataOnly:!0})){var u,c;if(n?.throwIfAborted(),a.timestamp>=r)break;if(a.timestamp+a.duration>t&&(u=a.duration,c=e.sampleRate,Number.isFinite(u)&&c>0&&u>Math.max(.1,4096/c)))return!0;++s%512==0&&await o()}return!1}async function*u(e,t,n,i){let l,o=await e.getDecoderConfig();if(i?.throwIfAborted(),!o||"mp4a.40.2"!==o.codec||!(await AudioDecoder.isConfigSupported(o)).supported)throw Error("Cannot preserve timestamps of sparse AAC audio with this decoder");i?.throwIfAborted();let s=new a.EncodedPacketSink(e),u=await s.getPacket(t-.05),c=[],f=[],m=new AudioDecoder({output(e){let a;try{let i=c.shift();if(void 0===i||0===e.numberOfFrames)throw Error("AAC packet/sample correspondence lost");a=new r.AudioSample(e);let l=Math.round(i*a.sampleRate)/a.sampleRate;l+a.numberOfFrames/a.sampleRate>t&&l<n&&f.push({timestamp:l,buffer:a.toAudioBuffer()})}catch(e){l??=e}finally{a?a.close():e.close()}},error(e){l??=e}}),d=()=>{"closed"!==m.state&&m.close()};i?.addEventListener("abort",d,{once:!0});try{i?.throwIfAborted(),m.configure(o);let e=async()=>{try{await m.flush()}catch(e){throw i?.throwIfAborted(),l??e}if(i?.throwIfAborted(),l)throw l;if(c.length)throw Error("AAC decoder did not return one sample per packet");return f.splice(0)},t=0;for await(let a of s.packets(u??void 0)){if(i?.throwIfAborted(),a.timestamp>=n)break;if(l)throw l;if(c.push(a.timestamp),m.decode(a.toEncodedAudioChunk()),++t%16==0)for(let t of(await e()))yield t}for(let t of(await e()))yield t}finally{i?.removeEventListener("abort",d),d()}}async function c(e,t,a){let{signal:r,base:n,from:i,to:o}=a;r?.throwIfAborted();let c=n+i,f=n+o,m=await s(e,c,f,r);r?.throwIfAborted();let d=m?u(e,c,f,r):a.wholeTrack?t.buffers(0):t.buffers(c,f);async function*h(){for await(let e of d)r?.throwIfAborted(),yield e}return(0,l.gatherChunks)(h(),a)}async function f(e,r,o,c){c?.throwIfAborted();let f=new n.Input({source:(0,i.fileSource)(e),formats:t.ALL_FORMATS});try{let e,t,n;try{if(!(e=await f.getPrimaryAudioTrack())||"aac"!==e.codec||"u"<typeof AudioDecoder||(n=await e.computeDuration(),t=await (0,l.trackBase)(new a.AudioBufferSink(e).buffers(0,.001)),!await s(e,t,t+n,c)))return null}catch(e){return c?.throwIfAborted(),null}c?.throwIfAborted();let i=await (0,l.gatherChunks)(u(e,t,t+n,c),{context:r,base:t,from:0,to:n,maxChannels:o});if(!i)throw Error("Sparse AAC track has no decoded audio");c?.throwIfAborted();let m=i.buffer.sampleRate,d=Math.max(1,Math.round(n*m)),h=r.createBuffer(i.buffer.numberOfChannels,d,m),p=Math.max(0,Math.round(-i.from*m));for(let e=0;e<h.numberOfChannels;e++){let t=i.buffer.getChannelData(e).subarray(p,p+d);h.getChannelData(e).set(t)}return h}finally{f.dispose()}}e.s(["gatherTrackAudio",0,c,"mayContainSparseAac",0,function(e,t=""){return/^(audio\/(mp4|aac|x-aac|m4a|x-m4a|matroska|x-matroska)|video\/(mp4|quicktime|x-matroska))$/i.test(e.type.split(";",1)[0])||/\.(m4a|aac|mp4|mov|mka|mkv)$/i.test(e.name)||/\.(m4a|aac|mp4|mov|mka|mkv)$/i.test(t)},"readSparseAacAudioFile",0,f])},233167,e=>{"use strict";e.s(["clipSampleSpan",0,function({startTime:e,duration:t},a){let r=Math.round(12e4*e),n=r+Math.round(12e4*t),i=Math.round(r*a/12e4);return{start:i,length:Math.max(0,Math.round(n*a/12e4)-i)}},"clipTimeAtSample",0,function(e,t,a,r){return Math.max(0,(e.start+a)/r-t)}])},86431,e=>{"use strict";let t=e=>"graphic"===e.type&&"ai.Composition"===e.definitionId,a=null,r=e=>[...e.overlay,e.main,...e.audio],n=e=>"audio"===e.type||"video"===e.type,i=e=>n(e)&&!0===e.solo;function l(e){let t=new Set;if(!e)return t;for(let a of r(e))i(a)&&t.add(a.id);return t}let o=new Set,s=null,u=null,c=null,f=o;function m(e,a){let n=new Map;for(let t of r(e))n.set(t.id,t.id);let i=(e,l,o)=>{if(!(o>4))for(let s of e){if(!t(s))continue;let e=a.find(e=>e.id===s.params.sceneId);if(e)for(let t of r(e.tracks))n.has(t.id)||n.set(t.id,l),i(t.elements,l,o+1)}};for(let t of r(e))i(t.elements,t.id,0);return n}let d=(e,t)=>e.get(t)??e.get(t.split("~")[0])??null,h=null,p=null,v=new Map;function g(e,t,a){let i=l(t);if(0===i.size)return o;let s=m(t,a),u=new Set;for(let t of r(e)){if(!n(t))continue;let e=d(s,t.id);e&&i.has(e)||u.add(t.id)}return u}e.s(["isSoloed",0,i,"isTrackSilent",0,function(e,t){return n(e)&&!0===e.muted||t.has(e.id)},"ownTrackOf",0,function(e){let t=a?.()??null;return t?.own?((t.own!==h||t.scenes!==p)&&(h=t.own,p=t.scenes,v=m(t.own,t.scenes)),d(v,e)??e):e},"resolve",0,g,"setSoloScope",0,function(e){a=e,s=null},"silencedBySolo",0,function(e){let t=a?.()??null,r=t?.own??e,n=t?.scenes??[];return e===s&&r===u&&n===c?f:(s=e,u=r,c=n,f=g(e,r,n))},"withSoloToggled",0,function(e,t,a=!1){let o=r(e).find(e=>e.id===t);if(!o||!n(o))return e;let s=l(e),u=new Set(a?s.has(t)&&1===s.size?[]:[t]:s);a||(u.has(t)?u.delete(t):u.add(t));let c=e=>{if(!n(e))return e;let t=i(e),a=u.has(e.id);if(t===a)return e;let{solo:r,...l}=e;return a?{...l,solo:!0}:l};return{...e,overlay:e.overlay.map(c),main:c(e.main),audio:e.audio.map(c)}}])},801909,e=>e.a(async(t,a)=>{try{var r=e.i(799153),n=e.i(939738),i=e.i(929908),l=e.i(221836),o=e.i(220476),s=e.i(520200),u=e.i(50179),c=e.i(86431),f=e.i(374451),m=e.i(240003),d=t([r,n,i,l,o,f]);[r,n,i,l,o,f]=d.then?(await d)():d;let M=/(голос|липсинк|озвуч|диктор|речь|voice|vocal|lipsync|lip-sync|narrat|speech|^vo[\s_.-])/i;function h(e){let t=e.params.voiceRole;return"yes"===t||"no"===t?t:"auto"}function p({element:e,mediaAsset:t}){let a=h(e);return"no"!==a&&!(0,u.readMixSettings)(e).duck&&(!!("yes"===a||M.test(e.name))||"video"===e.type||"audio"===e.type&&"upload"===e.sourceType&&t?.type==="video")}function v({element:e,mediaAsset:t}){return"audio"===e.type&&"library"===e.sourceType?{sourceKey:`library:${e.sourceUrl}`,audioUrl:e.sourceUrl}:t?{sourceKey:`media:${t.id}`,sourceFile:t.file}:null}function g({tracks:e,mediaAssets:t}){let a=new Map(t.map(e=>[e.id,e])),l=[],o=(0,c.silencedBySolo)(e);for(let t of[...e.overlay,e.main,...e.audio])if(!(0,c.isTrackSilent)(t,o))for(let e of t.elements){if(!(0,r.canElementHaveAudio)(e)||e.duration<=0||(0,i.isElementMuted)({element:e})||-40>=(0,i.getElementVolume)({element:e})&&!(0,i.hasAnimatedVolume)({element:e}))continue;let t=(0,r.hasMediaId)(e)?a.get(e.mediaId)??null:null;(0,n.doesElementHaveEnabledAudio)({element:e,mediaAsset:t})&&p({element:e,mediaAsset:t})&&l.push({element:e,mediaAsset:t})}return l}function y(e,t){let a=0;for(let r of e){if(t<r.start-.05)break;let e=0;t<r.start?e=-12*(t-(r.start-.05))/.05:t<=r.end?e=-12:t<r.end+.4&&(e=-12*(1-(t-r.end)/.4)),e<a&&(a=e)}return a}function b(e){let t=e.startTime+e.duration;return!!e.outer?.length||e.settings.fadeIn>0||e.settings.fadeOut>0||(0,i.hasAnimatedVolume)({element:e.element})||e.duckRanges.some(a=>a.start-.05<t&&a.end+.4>e.startTime)}function w(e,t){let a=(0,i.resolveEffectiveAudioGain)({element:e.element,trackMuted:e.trackMuted,localTime:t});if(0===a)return 0;let r=(0,u.fadeGainAt)(e.settings,t,e.duration),n=e.duckRanges.length?10**(y(e.duckRanges,e.startTime+t)/20):1;return a*r*n*function(e,t){if(!e?.length)return 1;let a=1;for(let r of e){let e=r.start/o.TICKS_PER_SECOND,n=r.duration/o.TICKS_PER_SECOND,l=Math.min(Math.max(t-e,0),n);a*=(0,u.fadeGainAt)({fadeIn:Math.min(u.FADE_MAX_SECONDS,r.fadeIn),fadeOut:Math.min(u.FADE_MAX_SECONDS,r.fadeOut),duck:!1},l,n),r.volume&&(a*=(0,i.dBToLinear)((0,f.resolveNumberAtTime)({baseValue:r.volume.base,animations:r.volume.animations,propertyPath:"volume",localTime:Math.round(l*o.TICKS_PER_SECOND)})))}return a}(e.outer,e.startTime+t)}function x(e,t,a){let r=Math.max(0,t),n=Math.max(r,Math.min(e.duration,a)),l=[r,n],s=(e,t,a)=>{let i=Math.max(r,e),o=Math.min(n,t);if(!(o<=i)){for(let e=i;e<o;e+=a)l.push(e);l.push(o)}},{fadeIn:u,fadeOut:c}=e.settings;for(let t of(u>0&&s(0,u,Math.max(.01,u/40)),c>0&&s(e.duration-c,e.duration,Math.max(.01,c/40)),e.duckRanges)){let a=t.start-e.startTime,r=t.end-e.startTime;s(a-.05,a,.01),s(r,r+.4,.04)}for(let t of((0,i.hasAnimatedVolume)({element:e.element})&&s(r,n,1/60),e.outer??[])){let a=t.start/o.TICKS_PER_SECOND-e.startTime,r=a+t.duration/o.TICKS_PER_SECOND;t.fadeIn>0&&s(a,a+t.fadeIn,Math.max(.01,t.fadeIn/40)),t.fadeOut>0&&s(r-t.fadeOut,r,Math.max(.01,t.fadeOut/40)),t.volume&&s(a,r,1/60)}l.sort((e,t)=>e-t);let f=[];for(let t of l)f.length&&t-f[f.length-1].localTime<1e-4||f.push({localTime:t,gain:w(e,t)});let m=[];for(let e=0;e<f.length;e++){let t=m[m.length-1],a=f[e],r=f[e+1];if(t&&r){let e=(a.localTime-t.localTime)/(r.localTime-t.localTime);if(1e-4>Math.abs(t.gain+(r.gain-t.gain)*e-a.gain))continue}m.push(a)}return m}e.s(["buildEnvelopeAutomation",0,x,"collectVoiceElements",0,g,"collectVoiceRanges",0,function({tracks:e,mediaAssets:t,speech:a}){let r=[];for(let{element:n,mediaAsset:i}of g({tracks:e,mediaAssets:t})){let e=n.startTime/o.TICKS_PER_SECOND,t=n.duration/o.TICKS_PER_SECOND,l=v({element:n,mediaAsset:i}),u=l&&a?a(l):null,c=n.retime?.mode==="curve";if(!u||c){r.push({start:e,end:e+t});continue}let f=n.trimStart/o.TICKS_PER_SECOND;for(let a of u){let i=(0,s.getClipTimeAtSourceTime)({sourceTime:a.start-f,retime:n.retime}),l=(0,s.getClipTimeAtSourceTime)({sourceTime:a.end-f,retime:n.retime}),o=Math.max(0,i),u=Math.min(t,l);u>o&&r.push({start:e+o,end:e+u})}}var n=r;let i=[...n].sort((e,t)=>e.start-t.start),l=[];for(let e of i){let t=l[l.length-1];t&&e.start-t.end<.5?t.end=Math.max(t.end,e.end):l.push({...e})}return l},"duckDbAt",0,y,"envelopeGainAt",0,w,"isEnvelopeDynamic",0,b,"isVoiceElement",0,p,"makeClipEnvelope",0,function({element:e,startTime:t,duration:a,voiceRanges:r,trackMuted:n}){let i=(0,u.readMixSettings)(e),l=(0,m.readOuterMix)(e.params);return{element:e,startTime:t,duration:a,settings:i,duckRanges:i.duck?r:[],trackMuted:n,...l.length?{outer:l}:{}}},"readVoiceRole",0,h,"renderEnvelopeGains",0,function(e,t,a,r=128){let n=new Float32Array(Math.max(0,t));if(t<=0)return n;let i=w(e,0);for(let l=0;l<t;l+=r){let o=Math.min(t,l+r),s=w(e,o/a),u=o-l;for(let e=l;e<o;e++)n[e]=i+(s-i)*(e-l)/u;i=s}return n},"scheduleEnvelopeOnGain",0,function({gain:e,env:t,contextTime:a,fromLocal:r,toLocal:n,now:i}){let l=Math.max(i,a);if(e.cancelScheduledValues(0),!b(t))return void e.setValueAtTime(w(t,r),l);let o=x(t,r,n);if(0===o.length)return;let s=l-a,u=w(t,r+Math.max(0,s));for(let t of(e.setValueAtTime(u,l),o)){let n=a+(t.localTime-r);n<=l||e.linearRampToValueAtTime(t.gain,n)}},"voiceSourceOf",0,v]),a()}catch(e){a(e)}},!1),44101,e=>{"use strict";let t=e=>e>0?20*Math.log10(e):-1/0,a=e=>e>0?-.691+10*Math.log10(e):-1/0,r=()=>new Promise(e=>setTimeout(e,0));function n(e){if(e?.aborted){if(e.reason instanceof Error&&"AbortError"===e.reason.name)throw e.reason;throw new DOMException("Audio mix cancelled","AbortError")}}async function i(e,t,a=!1){let l=performance.now(),o=!1;for(;;){n(t);let i=e.next();if(i.done)return n(t),i.value;(!a||!o||performance.now()-l>=8)&&(await r(),l=performance.now(),o=!0)}}function l({channels:e,sampleRate:r,signal:n}){return i(function*(e,r){let n,i,l,o,s=e[0]?.length??0;if(0===s)return{lufs:-70,peakDb:-1/0};let[u,c]=(n=.7071752369554196,l=1+(i=Math.tan(1681.974450955533*Math.PI/r))/.7071752369554196+i*i,o={b0:(1.5848647011308556+1.2587209302325617*i/.7071752369554196+i*i)/l,b1:2*(i*i-1.5848647011308556)/l,b2:(1.5848647011308556-1.2587209302325617*i/.7071752369554196+i*i)/l,a1:2*(i*i-1)/l,a2:(1-i/.7071752369554196+i*i)/l},n=.5003270373238773,l=1+(i=Math.tan(38.13547087602444*Math.PI/r))/n+i*i,[o,{b0:1,b1:-2,b2:1,a1:2*(i*i-1)/l,a2:(1-i/n+i*i)/l}]),f=Math.round(.1*r),m=Math.ceil(s/f),d=new Float64Array(m),h=0,p=0,v=2*r;for(let t of e){let e=0,a=0,r=0,n=0,i=0,l=0,o=0,m=0;for(let g=0;g<s;g+=v){let y=Math.min(s,g+v);for(let s=g;s<y;s++){let v=t[s],g=v<0?-v:v;g>h&&(h=g);let y=u.b0*v+u.b1*e+u.b2*a-u.a1*r-u.a2*n;a=e,e=v,n=r,r=y;let b=c.b0*y+c.b1*i+c.b2*l-c.a1*o-c.a2*m;l=i,i=y,m=o,o=b,d[s/f|0]+=b*b,p+=b*b}yield}}let g=4*f,y=[];for(let e=0;e+4<=m;e++){let t=(d[e]+d[e+1]+d[e+2]+d[e+3])/g;y.push(t)}if(0===y.length){let e=a(p/s);return{lufs:Number.isFinite(e)?Math.max(-70,e):-70,peakDb:t(h)}}let b=y.filter(e=>a(e)>-70);if(0===b.length)return{lufs:-70,peakDb:t(h)};let w=a(b.reduce((e,t)=>e+t,0)/b.length)-10,x=b.filter(e=>a(e)>w),M=a(x.reduce((e,t)=>e+t,0)/x.length);return{lufs:Number.isFinite(M)?M:-70,peakDb:t(h)}}(e,r),n)}async function o({channels:e,sampleRate:t,targetLufs:a=-14,ceilingDb:r=-1.5,signal:n}){let s=await l({channels:e,sampleRate:t,signal:n});if(s.lufs<=-60)return{before:s,after:s,gainDb:0};let u=s,c=0;for(let o=0;o<3;o++){let o=Math.max(-40,Math.min(30-c,a-u.lufs));if(.1>Math.abs(o))break;await i(function*(e,t){if(1!==t)for(let a of e)for(let e=0;e<a.length;e+=65536){let r=Math.min(a.length,e+65536);for(let n=e;n<r;n++)a[n]*=t;yield}}(e,10**(o/20)),n,!0),c+=o,await i(function*({channels:e,sampleRate:t,ceilingDb:a=-1.5,lookaheadMs:r=3,releaseMs:n=80}){let i=e[0]?.length??0,l=10**(a/20),o=t=>{let a=0;for(let r of e){let e=r[t]<0?-r[t]:r[t];e>a&&(a=e)}return a>l?l/a:1},s=0;for(let e=0;e<i;e++)1>o(e)&&s++,(e+1)%65536==0&&(yield);if(0===s)return 0;let u=Math.max(1,Math.round(r/1e3*t)),c=2*u+2,f=new Int32Array(c),m=new Float32Array(c),d=0,h=0,p=new Float32Array(u),v=0,g=0,y=1-Math.exp(-1/(n/1e3*t)),b=1;for(let t=0;t<i;t++){let a=Math.min(i-1,t+u);for(;g<=a;){let e=o(g);for(;h>0&&m[(d+h-1)%c]>=e;)h--;let t=(d+h)%c;f[t]=g,m[t]=e,h++,g++}for(;h>0&&f[d]<t-u;)d=(d+1)%c,h--;let r=m[d],n=t%u;v+=r-(t>=u?p[n]:0),p[n]=r;let l=Math.min(v/Math.min(t+1,u),o(t));for(let a of(b=l<b?l:b+(l-b)*y,e))a[t]*=b;(t+1)%65536==0&&(yield)}for(let t of e)for(let e=0;e<i;e++)t[e]>l?t[e]=l:t[e]<-l&&(t[e]=-l),(e+1)%65536==0&&(yield);return s}({channels:e,sampleRate:t,ceilingDb:r}),n,!0),u=await l({channels:e,sampleRate:t,signal:n})}return{before:s,after:u,gainDb:c}}e.s(["normalizeLoudness",0,o])},738774,e=>{"use strict";e.s(["detectSpeech",0,function(e){let{amplitudes:t,bucketSize:a,sampleRate:r}=e;if(!t.length||!r)return[];let n=a/r,i=Math.max(1,Math.round(.03/n)),l=i*n,o=new Float32Array(Math.ceil(t.length/i));for(let e=0;e<o.length;e++){let a=0,r=Math.min(t.length,(e+1)*i);for(let n=e*i;n<r;n++)t[n]>a&&(a=t[n]);o[e]=a>0?20*Math.log10(a):-120}let s=Float32Array.from(o).sort(),u=s[Math.floor(.95*s.length)]??-120;if(u<-60)return[];let c=Math.max(-50,u-26),f=[],m=-1;for(let e=0;e<=o.length;e++){let t=e<o.length&&o[e]>c;t&&m<0&&(m=e),!t&&m>=0&&(f.push({start:m*l,end:e*l}),m=-1)}let d=[];for(let e of f){let t=d[d.length-1];t&&e.start-t.end<.3?t.end=e.end:d.push({...e})}return d.filter(e=>e.end-e.start>=.08).map(e=>({start:e.start,end:e.end+.12}))}])},732750,e=>e.a(async(t,a)=>{try{e.s(["analyseSpeech",()=>l,"speechIfReady",()=>o]);var r=e.i(437560),n=e.i(738774),i=t([r]);[r]=i.then?(await i)():i;let s=new Map,u=new Map;function l(e){let t=s.get(e.sourceKey);if(void 0!==t)return Promise.resolve(t);let a=u.get(e.sourceKey);return a||(a=r.waveformCache.getSourceSummary(e).then(n.detectSpeech).catch(()=>null).then(t=>(s.set(e.sourceKey,t),u.delete(e.sourceKey),t)),u.set(e.sourceKey,a)),a}function o(e){let t=s.get(e.sourceKey);return void 0===t&&l(e),t}a()}catch(e){a(e)}},!1),972640,e=>e.a(async(t,a)=>{try{var r=e.i(445171),n=e.i(405645),i=e.i(221836),l=e.i(220476),o=t([r,n,i,l]);[r,n,i,l]=o.then?(await o)():o;let d={ll:1,lr:0,rl:0,rr:1};function s(e){let t="number"==typeof e&&Number.isFinite(e)?e:0;return Math.max(-100,Math.min(100,t))}function u(e){return s(e.params.pan)}function c(e){return(0,r.hasKeyframesForPath)({animations:e.animations,propertyPath:"pan"})}function f(e,t){let a=u(e);return c(e)?s((0,n.resolveAnimationPathValueAtTime)({animations:e.animations,propertyPath:"pan",localTime:Math.max(0,Math.round(t*l.TICKS_PER_SECOND)),fallbackValue:a})):a}function m(e,t){let a=s(e)/100,r=Math.abs(a);return t.ll=a<0?1-r/2:1-r,t.lr=a<0?r/2:0,t.rl=a>0?r/2:0,t.rr=a>0?1-r/2:1-r,t}e.s(["CENTRE",0,d,"PAN_MAX",0,100,"PAN_MIN",0,-100,"PAN_PATH",0,"pan","buildPanAutomation",0,function(e,t,a,r=1/30){let n=Math.max(0,t),i=Math.max(n,a),l=[];if(!c(e)){let t=u(e);return[{localTime:n,pan:t}]}for(let t=n;t<i;t+=r)l.push({localTime:t,pan:f(e,t)});l.push({localTime:i,pan:f(e,i)});let o=[];for(let e=0;e<l.length;e++){let t=o[o.length-1],a=l[e],r=l[e+1];if(t&&r){let e=(a.localTime-t.localTime)/(r.localTime-t.localTime);if(.05>Math.abs(t.pan+(r.pan-t.pan)*e-a.pan))continue}o.push(a)}return o},"hasAnimatedPan",0,c,"isPanned",0,function(e){return c(e)||0!==u(e)},"panMatrix",0,function(e){return 0===s(e)?d:m(e,{...d})},"readPan",0,u,"renderPanValues",0,function(e,t,a,r=128){if(!c(e)||t<=0)return null;let n=new Float32Array(t),i=f(e,0);for(let l=0;l<t;l+=r){let o=Math.min(t,l+r),s=f(e,o/a),u=o-l;for(let e=l;e<o;e++)n[e]=i+(s-i)*(e-l)/u;i=s}return n},"writePanMatrix",0,m]),a()}catch(e){a(e)}},!1),327866,e=>{"use strict";let t=(0,e.i(768834).create)()(e=>({urls:new Set,replacing:null,markMissing:t=>e(e=>e.urls.has(t)?e:{urls:new Set([...e.urls,t])}),markFound:t=>e(e=>e.urls.has(t)?{urls:new Set([...e.urls].filter(e=>e!==t))}:e),startReplace:t=>e({replacing:t})}));async function a(t){let{EditorCore:a}=await e.A(10854);return a.getInstance().media.getAssets().find(e=>e.librarySourceUrl===t)?.file??null}e.s(["libraryCopy",0,a,"useMissingLibrary",0,t])},659944,e=>{"use strict";let t,a=(e,t,a,r,n,i,l,o="linear",s={})=>({key:e,label:t,kind:"number",unit:a,min:r,max:n,default:i,step:l,scale:o,...s}),r=(e,t,r,n,i,l=.1,o={})=>a(e,t,"dB",r,n,i,l,"db",o),n=(e,t,r,n,i,l={})=>a(e,t,"Hz",r,n,i,1,"log",l),i=(e,t,r,n=0,i=100)=>a(e,t,"%",n,i,r,1),l=(e,t,a=0,r={})=>({key:e,label:t,kind:"toggle",unit:"",min:0,max:1,default:a,step:1,scale:"linear",snap:!0,...r}),o=(e,t,a,r=0,n={})=>({key:e,label:t,kind:"choice",unit:"",min:0,max:a.length-1,default:r,step:1,scale:"linear",snap:!0,options:a,...n}),s=[{value:"bell",label:"Bell"},{value:"lowshelf",label:"Low shelf"},{value:"highshelf",label:"High shelf"},{value:"highpass",label:"Low cut"},{value:"lowpass",label:"High cut"},{value:"notch",label:"Notch"}],u=(e,t)=>`b${e}.${t}`,c=[{id:"eq",name:"Equalizer",short:"EQ",reduces:!1,graph:"response",tail:!1,params:(t=[r("output","Output",-24,24,0)],[{on:0,type:3,freq:80,q:.71},{on:1,type:1,freq:120,q:.71},{on:1,type:0,freq:400,q:1},{on:0,type:0,freq:1e3,q:1},{on:1,type:0,freq:2500,q:1},{on:0,type:0,freq:6e3,q:1},{on:1,type:2,freq:8e3,q:.71},{on:0,type:4,freq:16e3,q:.71}].forEach((e,i)=>{let c=i+1;t.push(l(u(c,"on"),"On",e.on,{band:c}),o(u(c,"type"),"Type",s,e.type,{band:c}),n(u(c,"freq"),"Frequency",20,2e4,e.freq,{band:c}),r(u(c,"gain"),"Gain",-24,24,0,.1,{band:c}),a(u(c,"q"),"Q","",.1,18,e.q,.01,"log",{band:c}),a(u(c,"slope"),"Slope","dB/oct",12,24,12,12,"linear",{band:c,snap:!0}))}),t)},{id:"compressor",name:"Compressor",short:"Comp",reduces:!0,graph:"curve",tail:!1,params:[r("threshold","Threshold",-60,0,-18),a("ratio","Compression ratio",":1",1,20,3,.1,"log"),r("knee","Knee",0,24,6,.5),a("attack","Attack","ms",.1,300,10,.1,"log"),a("release","Release","ms",5,3e3,120,1,"log"),r("makeup","Makeup",-12,24,0),l("autoMakeup","Auto makeup"),a("lookahead","Lookahead","ms",0,10,0,.1),o("detector","Detector",[{value:"peak",label:"Peak"},{value:"rms",label:"RMS"}]),n("scLowCut","Sidechain low cut",20,500,20),i("link","Stereo link",100),i("mix","Mix",100)]},{id:"gate",name:"Gate / Expander",short:"Gate",reduces:!0,graph:"curve",tail:!1,params:[r("threshold","Threshold",-80,0,-45),r("range","Range",-80,0,-40),a("ratio","Expansion ratio",":1",1,20,20,.1,"log"),a("attack","Attack","ms",.05,100,1,.05,"log"),a("hold","Hold","ms",0,2e3,50,1),a("release","Release","ms",5,4e3,150,1,"log"),r("hysteresis","Hysteresis",0,12,3,.5),n("scLowCut","Sidechain low cut",20,2e3,20),n("scHighCut","Sidechain high cut",200,2e4,2e4),a("lookahead","Lookahead","ms",0,10,0,.1)]},{id:"deesser",name:"De-esser",short:"De-ess",reduces:!0,graph:"response",tail:!1,params:[n("freq","Frequency",3e3,12e3,6500),r("threshold","Threshold",-60,0,-30),r("range","Range",0,24,8,.5),o("mode","Mode",[{value:"split",label:"Split band"},{value:"wide",label:"Wide band"}]),l("listen","Listen",0,{transient:!0})]},{id:"limiter",name:"Limiter",short:"Lim",reduces:!0,graph:null,tail:!1,params:[r("gain","Gain",-12,24,0),r("ceiling","Ceiling",-12,0,-1),a("release","Release","ms",10,1e3,60,1,"log")]},{id:"saturation",name:"Saturator",short:"Sat",reduces:!1,graph:null,tail:!1,params:[r("drive","Drive",0,36,6),o("type","Type",[{value:"soft",label:"Soft"},{value:"tube",label:"Tube"},{value:"tape",label:"Tape"}]),i("tone","Tone",0,-100,100),i("mix","Mix",100),r("output","Output",-24,12,0)]},{id:"width",name:"Stereo width",short:"Width",reduces:!1,graph:null,tail:!1,params:[i("width","Width",100,0,200),a("monoBelow","Mono below","Hz",0,500,0,5),a("balance","Balance","",-100,100,0,1)]},{id:"delay",name:"Delay",short:"Delay",reduces:!1,graph:null,tail:!0,params:[a("time","Time","ms",1,2e3,250,1,"log"),i("feedback","Feedback",30,0,95),l("pingPong","Ping-pong"),n("lowCut","Low cut",20,2e3,100),n("highCut","High cut",500,2e4,6e3),i("mix","Mix",25)]},{id:"reverb",name:"Reverb",short:"Rev",reduces:!1,graph:null,tail:!0,params:[a("preDelay","Pre-delay","ms",0,250,20,1),a("decay","Decay","s",.2,20,1.8,.1,"log"),i("size","Size",60),i("damping","Damping",40),n("lowCut","Low cut",20,1e3,120),n("highCut","High cut",1e3,2e4,9e3),i("mix","Mix",20)]}];c.map(e=>e.id);let f=new Map(c.map(e=>[e.id,e])),m=new Map(c.map(e=>[e.id,new Map(e.params.map(e=>[e.key,e]))])),d=(e,t,a)=>Math.min(a,Math.max(t,e)),h=e=>Math.round(1e3*e)/1e3;function p(e,t){let a;if("choice"===e.kind){let r=e.options??[];return(a="string"==typeof t?r.findIndex(e=>e.value===t):"number"==typeof t?Math.round(t):-1)>=0&&a<r.length?a:void 0}if("boolean"==typeof t)a=+!!t;else if("number"==typeof t)a=t;else{if(!("string"==typeof t&&""!==t.trim()&&Number.isFinite(Number(t))))return;a=Number(t)}if(Number.isFinite(a))return"toggle"===e.kind?+(a>.5):(a=d(a,e.min,e.max),e.snap?d(e.min+Math.round((a-e.min)/e.step)*e.step,e.min,e.max):h(a))}function v(e,t){let a=p(e,t);if(void 0!==a)return"choice"===e.kind?e.options?.[a]?.value:a}e.s(["EQ_BANDS",0,8,"EQ_BAND_TYPES",0,s,"PROCESSORS",0,c,"RATIO_INFINITE",0,20,"cleanParams",0,function(e,t){let a={};if(!t||"object"!=typeof t)return a;for(let r of f.get(e)?.params??[]){if(r.transient||!(r.key in t))continue;let e=v(r,t[r.key]);void 0!==e&&(a[r.key]=e)}return a},"defaultParams",0,function(e){let t={};for(let a of f.get(e)?.params??[])a.transient||(t[a.key]="choice"===a.kind?a.options?.[a.default]?.value??"":a.default);return t},"eqBandParams",0,e=>(f.get("eq")?.params??[]).filter(t=>t.band===e),"eqKey",0,u,"isProcessor",0,e=>"string"==typeof e&&f.has(e),"kernelValue",0,p,"paramAt",0,function(e,t){let a=d(t,0,1),r="log"===e.scale&&e.min>0?e.min*(e.max/e.min)**a:e.min+a*(e.max-e.min);return h(d(e.min+Math.round((r-e.min)/e.step)*e.step,e.min,e.max))},"paramOf",0,(e,t)=>m.get(e)?.get(t)??null,"paramPosition",0,function(e,t){let a=d(t,e.min,e.max);return e.max===e.min?0:"log"===e.scale&&e.min>0?Math.log(a/e.min)/Math.log(e.max/e.min):(a-e.min)/(e.max-e.min)},"processorOf",0,e=>f.get(e)??null,"resolveParams",0,function(e,t){let a={};for(let r of f.get(e)?.params??[]){let e=!r.transient&&t&&r.key in t?p(r,t[r.key]):void 0;a[r.key]=e??r.default}return a},"storedValue",0,v])},668682,e=>{"use strict";var t=e.i(659944);let a="master",r=Object.freeze({}),n=Object.freeze({inserts:Object.freeze([])}),i=(e,t,a)=>Math.min(a,Math.max(t,e)),l=e=>"number"==typeof e&&Number.isFinite(e),o=e=>Math.round(100*e)/100,s=e=>Math.round(10*e)/10,u=(e,t)=>e===t||JSON.stringify(e??null)===JSON.stringify(t??null),c=e=>[...e.overlay,e.main,...e.audio],f=e=>!!e&&("audio"===e.type||"video"===e.type),m=e=>e<=-60?0:10**(e/20),d=(e,t)=>{for(let a=1;;a++)if(!t.has(`${e}-${a}`))return`${e}-${a}`};function h(e){if(!Array.isArray(e))return[];let a=[],r=new Set;for(let n of e){if(a.length>=8)break;if(!n||"object"!=typeof n)continue;let{id:e,type:i,on:l,params:o}=n;if(!(0,t.isProcessor)(i))continue;let s="string"==typeof e?e.trim().slice(0,64):"";(!s||r.has(s))&&(s=d(i,r)),r.add(s);let u=(0,t.cleanParams)(i,o);a.push(!1===l?{id:s,type:i,on:!1,params:u}:{id:s,type:i,params:u})}return a}let p=e=>!e||void 0===e.gainDb&&void 0===e.pan&&!e.inserts?.length&&!e.sends?.length&&void 0===e.out;function v(e){if(!e||"object"!=typeof e)return r;let t={},n=l(e.gainDb)?i(o(e.gainDb),-60,12):0;0!==n&&(t.gainDb=n);let u=l(e.pan)?i(Math.round(e.pan),-100,100):0;0!==u&&(t.pan=u);let c=h(e.inserts);c.length&&(t.inserts=c);let f=function(e){if(!Array.isArray(e))return[];let t=[];for(let r of e){if(!r||"object"!=typeof r)continue;let{bus:e,db:n,pre:o}=r;if("string"!=typeof e||!e||e===a)continue;let u={bus:e,db:l(n)?i(s(n),-60,12):-12};!0===o&&(u.pre=!0);let c=t.findIndex(t=>t.bus===e);c>=0?t[c]=u:t.length<8&&t.push(u)}return t}(e.sends);return f.length&&(t.sends=f),"string"==typeof e.out&&e.out&&e.out!==a&&(t.out=e.out),p(t)?r:t}let g=["reverb","delay","group"],y={reverb:"Reverb",delay:"Delay",group:"Bus"},b=(e,a)=>Object.freeze({id:e,name:y[a],kind:a,gainDb:0,inserts:[{id:`${e}-1`,type:a,params:{...(0,t.defaultParams)(a),mix:100}}]}),w=Object.freeze([b("bus-reverb","reverb"),b("bus-delay","delay")]),x=e=>w.find(t=>t.id===e)??null,M=e=>null!==x(e);function k(e){if(!e||"object"!=typeof e||"string"!=typeof e.id||!e.id.trim()||e.id===a)return null;let t=e.id.trim().slice(0,64),r=x(t),n=r?r.kind:g.includes(e.kind)?e.kind:"group",s={id:t,name:"string"==typeof e.name&&e.name.trim()?e.name.trim().slice(0,40):r?.name??y[n],kind:n,gainDb:l(e.gainDb)?i(o(e.gainDb),-60,12):0,inserts:h(e.inserts)},u=l(e.pan)?i(Math.round(e.pan),-100,100):0;return 0!==u&&(s.pan=u),!0===e.muted&&(s.muted=!0),s}function S(e){if(!Array.isArray(e))return[];let t=[],a=0;for(let r of e){let e=k(r);if(!e||t.some(t=>t.id===e.id))continue;let n=x(e.id);if(n){u(e,n)||t.push(e);continue}a>=8-w.length||(a++,t.push(e))}return t}let P=new WeakMap;function E(e){if(!f(e))return r;let t=e.mix;if(!t||"object"!=typeof t)return r;let a=P.get(t);return a||(a=v(t),P.set(t,a)),a}let _=(e,t)=>e?c(e).find(e=>e.id===t)??null:null,A=(e,t)=>E(_(e,t)),T=new WeakMap,C=Object.freeze([]);function I(e){let t=e?.main?.master?.inserts;if(!t||!Array.isArray(t)||0===t.length)return C;let a=T.get(t);return a||(a=h(t),T.set(t,a)),a}let D=new WeakMap;function L(e){let t=e?.main?.master?.buses;if(!t||!Array.isArray(t)||0===t.length)return w;let a=D.get(t);if(!a){let e=S(t);a=[...w.map(t=>e.find(e=>e.id===t.id)??t),...e.filter(e=>!M(e.id))],D.set(t,a)}return a}let R=(e,t)=>L(e).find(e=>e.id===t)??null;function O(e,t){return t===a?"master":R(e,t)?"bus":f(_(e,t))?"track":null}function F(e,t){if(t===a)return I(e);let r=R(e,t);return r?r.inserts:A(e,t).inserts??C}function N(e){if(!e)return!1;if(I(e).length>0)return!0;for(let t of c(e))if(!p(E(t)))return!0;return!1}function z(e,t,a){return function(e,t,a){if(e.main.id===t){let t=a(e.main);return t===e.main?e:{...e,main:t}}let r=e.overlay.findIndex(e=>e.id===t);if(r>=0){let t=e.overlay[r];if(!f(t))return e;let n=a(t);if(n===t)return e;let i=[...e.overlay];return i[r]=n,{...e,overlay:i}}let n=e.audio.findIndex(e=>e.id===t);if(n<0)return e;let i=a(e.audio[n]);if(i===e.audio[n])return e;let l=[...e.audio];return l[n]=i,{...e,audio:l}}(e,t,e=>{let t=E(e),r=v("function"==typeof a?a(t):{...t,...a});if(u(t,r))return e;let{mix:n,...i}=e;return p(r)?i:{...i,mix:r}})}function q(e,t){let a=e.main.master,r=h(a?.inserts),n=S(a?.buses),i=void 0!==t.inserts?h(t.inserts):r,o=void 0!==t.buses?S(t.buses):n;if(u(i,r)&&u(o,n))return e;let s=a?.gainDb,c=a?.ceilingDb,f={gainDb:l(s)?s:0};l(c)&&(f.ceilingDb=c),i.length&&(f.inserts=i),o.length&&(f.buses=o);let{master:m,...d}=e.main,p=0===f.gainDb&&void 0===f.ceilingDb&&!i.length&&!o.length;return{...e,main:p?d:{...d,master:f}}}function B(e,t,r){let n=h(r);if(u(n,F(e,t)))return e;if(t===a)return q(e,{inserts:n});let i=R(e,t);return i?W(e,{...i,inserts:n}):z(e,t,{inserts:n})}function H(e){let t=new Set;if(!e)return t;for(let a of c(e))for(let e of E(a).inserts??[])t.add(e.id);for(let a of I(e))t.add(a.id);for(let a of L(e))for(let e of a.inserts)t.add(e.id);return t}function U(e,a,r){return(0,t.isProcessor)(a)?{id:d(a,H(e)),type:a,params:{...(0,t.defaultParams)(a),...(0,t.cleanParams)(a,r)}}:null}function W(e,t){let a=k(t);if(!a)return e;let r=L(e),n=r.findIndex(e=>e.id===a.id);return n<0&&r.length>=8||n>=0&&u(r[n],a)?e:q(e,{buses:n>=0?r.map((e,t)=>t===n?a:e):[...r,a]})}let G=new WeakMap;function $(e){if(!e||0===e.length)return n;let a=G.get(e);return a||(a={inserts:h(e).map(e=>({id:e.id,type:e.type,on:!1!==e.on,params:(0,t.resolveParams)(e.type,e.params)}))},G.set(e,a)),a}let K=new WeakMap;e.s(["MASTER_STRIP",0,a,"MAX_BUSES",0,8,"MAX_INSERTS",0,8,"NO_CHAIN",0,n,"SEND_DB_MIN",0,-60,"STRIP_DB_MAX",0,12,"STRIP_DB_MIN",0,-60,"busOf",0,R,"busesOf",0,L,"cleanBuses",0,S,"cleanInserts",0,h,"copiedInserts",0,function(e,t){let a=H(e);return h(t).map(e=>{let t=d(e.type,a);return a.add(t),{...e,id:t,params:{...e.params}}})},"findTrack",0,_,"hasMixState",0,N,"insertOf",0,(e,t,a)=>F(e,t).find(e=>e.id===a)??null,"insertsOf",0,F,"isDefaultBus",0,M,"isEmptyMix",0,p,"kernelPatch",0,function(e,a){let r={};for(let[n,i]of Object.entries(a)){let a=(0,t.paramOf)(e,n),l=a?(0,t.kernelValue)(a,i):void 0;void 0!==l&&(r[n]=l)}return r},"masterInsertsOf",0,I,"mixOf",0,E,"mixStateKey",0,function(e,t=e=>!0===e.muted){let a=[],r=new Set;for(let n of c(e)){if(!f(n)||t(n))continue;let e=E(n);if(!p(e))for(let t of(a.push([n.id,e]),e.out&&r.add(e.out),e.sends??[]))r.add(t.bus)}let n=I(e);return 0===a.length&&0===n.length?"":JSON.stringify({strips:a,buses:L(e).filter(e=>r.has(e.id)).map(e=>e.muted?[e.id,"muted"]:e),master:n})},"movedInsert",0,function(e,t,a,r){let n=F(e,t),l=n.findIndex(e=>e.id===a);if(l<0||!Number.isFinite(r))return e;let o=i(Math.round(r),0,n.length-1);if(o===l)return e;let s=n.filter(e=>e.id!==a);return s.splice(o,0,n[l]),B(e,t,s)},"newBus",0,function(e,t="group",a){let r=L(e);if(r.length>=8||!g.includes(t))return null;let n=new Set(r.map(e=>e.id));for(let t of e?c(e):[])n.add(t.id);let i=1;for(;n.has(`bus-${i}`);)i++;let l=`bus-${i}`,o=r.filter(e=>e.kind===t).length+1,s="group"===t?null:U(e,t,{mix:100});return{id:l,name:a?.trim()||`${y[t]} ${o}`,kind:t,gainDb:0,inserts:s?[s]:[]}},"newInsert",0,U,"resolveMix",0,function(e){let t=K.get(e);if(t)return t;let r=L(e),n=new Set(r.map(e=>e.id)),i=new Set,l=new Map;for(let t of c(e)){let e=E(t);if(p(e))continue;let r=e.gainDb??0,o=(e.sends??[]).filter(e=>n.has(e.bus)).map(e=>({bus:e.bus,db:e.db,gain:m(e.db),pre:!0===e.pre})),s=e.out&&n.has(e.out)?e.out:a;for(let e of(s!==a&&i.add(s),o))i.add(e.bus);l.set(t.id,{id:t.id,gainDb:r,gain:m(r),pan:e.pan??0,chain:$(e.inserts),sends:o,out:s})}let o=r.map(e=>({id:e.id,name:e.name,kind:e.kind,gainDb:e.gainDb,gain:m(e.gainDb),pan:e.pan??0,muted:!0===e.muted,chain:$(e.inserts),used:i.has(e.id)})),s={active:N(e),strips:l,buses:o,master:$(I(e))};return K.set(e,s),s},"stripKind",0,O,"stripOf",0,(e,t)=>e.strips.get(t)??{id:t,gainDb:0,gain:1,pan:0,chain:n,sends:[],out:a},"trackMixOf",0,A,"withBus",0,W,"withInsert",0,function(e,a,r,n){if(!(0,t.isProcessor)(r?.type)||!O(e,a))return e;let l=F(e,a);if(l.length>=8)return e;let o=H(e),s={...r,id:r.id&&!o.has(r.id)?r.id:d(r.type,o)},u=void 0!==n&&Number.isFinite(n)?i(Math.round(n),0,l.length):l.length;return B(e,a,[...l.slice(0,u),s,...l.slice(u)])},"withInsertOn",0,function(e,t,a,r){let n=F(e,t);return n.some(e=>e.id===a)?B(e,t,n.map(e=>{if(e.id!==a)return e;let{on:t,...n}=e;return r?n:{...n,on:!1}})):e},"withInsertParams",0,function(e,a,r,n){let i=F(e,a);return i.some(e=>e.id===r)?B(e,a,i.map(e=>e.id===r?{...e,params:{...e.params,...(0,t.cleanParams)(e.type,n)}}:e)):e},"withInserts",0,B,"withSend",0,function(e,t,a,r){return null===r||R(e,a)?z(e,t,e=>{let t=e.sends??[],n=t.find(e=>e.bus===a);if(null===r)return{...e,sends:t.filter(e=>e.bus!==a)};let i={bus:a,db:r.db??n?.db??-12,pre:r.pre??n?.pre};return{...e,sends:n?t.map(e=>e.bus===a?i:e):[...t,i]}}):e},"withTrackMix",0,z,"withoutBus",0,function(e,t){let a=L(e);if(!a.some(e=>e.id===t))return e;let r=q(e,{buses:a.filter(e=>e.id!==t)});if(M(t))return r;for(let e of c(r)){let a=E(e);(a.out===t||a.sends?.some(e=>e.bus===t))&&(r=z(r,e.id,{out:a.out===t?void 0:a.out,sends:(a.sends??[]).filter(e=>e.bus!==t)}))}return r},"withoutInsert",0,function(e,t,a){let r=F(e,t);return r.some(e=>e.id===a)?B(e,t,r.filter(e=>e.id!==a)):e}])},753240,857756,e=>{"use strict";e.s(["chainCore",0,function(e){var t=["eq","compressor","gate","deesser","limiter","saturation","width","delay","reverb"],a=20/Math.LN10,r=Math.LN10/20;function n(e){for(var a=0;a<t.length;a++)if(t[a]===e)return!0;return!1}function i(e,t,a){if(!e)return a;var r=e[t];return"number"==typeof r&&r==r&&r!==1/0&&r!==-1/0?r:a}function l(e,t,a){return e<t?t:e>a?a:e}function o(e){return e>1e-10?Math.log(e)*a:-200}function s(e){return Math.exp(e*r)}function u(e,t){var a=e*t/1e3;return a>0?Math.exp(-1/a):0}function c(e){return Math.max(1,Math.round(.01*e))}function f(e){var t=new Float64Array(4);return t[0]=e,t[1]=e,t}function m(e,t,a){if(e[1]=t,e[0]===t){e[3]=0;return}e[2]=(t-e[0])/a,e[3]=a}function d(e,t){e[0]=t,e[1]=t,e[3]=0}function h(e,t,a,r,n,i,o){if(e<0){i[o]=1,i[o+1]=0,i[o+2]=0,i[o+3]=0,i[o+4]=0;return}var s,u=2*Math.PI*l(t,1,.49*n)/n,c=Math.cos(u),f=Math.sin(u)/(2*(r>.01?r:.01)),m=Math.pow(10,a/40),d=1,h=0,p=0,v=1,g=0,y=0;0===e?(d=1+f*m,h=-2*c,p=1-f*m,v=1+f/m,g=-2*c,y=1-f/m):1===e?(s=2*Math.sqrt(m)*f,d=m*(m+1-(m-1)*c+s),h=2*m*(m-1-(m+1)*c),p=m*(m+1-(m-1)*c-s),v=m+1+(m-1)*c+s,g=-2*(m-1+(m+1)*c),y=m+1+(m-1)*c-s):2===e?(s=2*Math.sqrt(m)*f,d=m*(m+1+(m-1)*c+s),h=-2*m*(m-1+(m+1)*c),p=m*(m+1+(m-1)*c-s),v=m+1-(m-1)*c+s,g=2*(m-1-(m+1)*c),y=m+1-(m-1)*c-s):(3===e?(d=(1+c)/2,h=-(1+c),p=(1+c)/2):4===e?(d=(1-c)/2,h=1-c,p=(1-c)/2):(d=1,h=-2*c,p=1),v=1+f,g=-2*c,y=1-f),i[o]=d/v,i[o+1]=h/v,i[o+2]=p/v,i[o+3]=g/v,i[o+4]=y/v}function p(e,t,a,r){var n=2*Math.PI*a/r,i=Math.cos(n),l=Math.sin(n),o=Math.cos(2*n),s=Math.sin(2*n),u=e[t]+e[t+1]*i+e[t+2]*o,c=-(e[t+1]*l+e[t+2]*s),f=1+e[t+3]*i+e[t+4]*o,m=-(e[t+3]*l+e[t+4]*s),d=u*u+c*c;return d>1e-30?10*Math.log10(d/(f*f+m*m)):-300}function v(){var e=new Float64Array(16);return e[0]=1,e[5]=1,{c:e,s:new Float64Array(4)}}var g=new Float64Array(5);function y(e,t,a,r,n,i,l,o){h(t,a,r,n,i,g,0);for(var s=e.c,u=!1,c=0;c<5;c++)s[5+c]=g[c],s[c]!==g[c]&&(u=!0);if(o||!u){for(var f=0;f<5;f++)s[f]=s[5+f],s[10+f]=0;s[15]=0;return}for(var m=0;m<5;m++)s[10+m]=(s[5+m]-s[m])/l;s[15]=l}function b(e){var t;return 0===e.c[15]&&1===(t=e.c)[0]&&0===t[1]&&0===t[2]&&0===t[3]&&0===t[4]}function w(e,t,a,r){var n=e[0]*r+t[a];return t[a]=e[1]*r-e[3]*n+t[a+1]+1e-20-1e-20,t[a+1]=e[2]*r-e[4]*n,n}function x(e,t,a){var r=i(e,"b"+t+".on",0)>.5,n=Math.round(i(e,"b"+t+".type",0)),l=i(e,"b"+t+".freq",1e3),o=i(e,"b"+t+".gain",0),s=i(e,"b"+t+".q",.71),u=i(e,"b"+t+".slope",12)>=18?24:12;if(a[0]=-1,a[4]=-1,r){if(0===n||1===n||2===n){if(0===o)return;a[0]=n,a[1]=l,a[2]=o,a[3]=s;return}if(5===n){a[0]=5,a[1]=l,a[2]=0,a[3]=s;return}(3===n||4===n)&&(a[0]=n,a[1]=l,a[2]=0,24===u?(a[3]=.541196100146197,a[4]=n,a[5]=l,a[6]=0,a[7]=s/.7071067811865476*1.3065629648763766):a[3]=s)}}function M(e,t,a,r){var n=e-t;if(r>0&&2*n>-r&&2*n<r){var i=n+r/2;return(a-1)*i*i/(2*r)}return n>0?(a-1)*n:0}function k(e){return e>=20?0:1/(e>1?e:1)}function S(e){var t=i(e,"makeup",0);return .5>i(e,"autoMakeup",0)?t:t-.5*M(0,i(e,"threshold",-18),k(i(e,"ratio",3)),i(e,"knee",6))}function P(e,t){return Math.round(l(i(e,"lookahead",0),0,10)*t/1e3)}function E(e,t,a,r){if(e>=t)return 0;if(r>=20)return a;var n=(e-t)*(r-1);return n>a?n:a}function _(e){return Math.max(1,Math.round(5*e/1e3))+12}function A(e,t){var a=l(i(e,"time",250),1,2e3)/1e3,r=l(i(e,"feedback",30),0,95)/100;return Math.round(Math.min(a*((r>.001?Math.ceil(Math.log(.001)/Math.log(r)):1)+1),60)*t)}var T=[142,107,379,277],C=[.75,.75,.625,.625],I=[672,4453,1800,3720,908,4217,2656,3163];function D(e,t){return Math.round((l(i(e,"decay",1.8),.1,30)+l(i(e,"preDelay",20),0,250)/1e3)*t)}function L(t,a,p){if(!n(t)||!(a>0))return null;var g=p||{};return"eq"===t?function(e,t){for(var a=c(e),r=[],n=0;n<16;n++)r.push(v());var l=f(s(i(t,"output",0))),o=new Float64Array(8),u={};function h(t){for(var n=1;n<=8;n++){x(u,n,o);for(var c=0;c<2;c++){var f=4*c;y(r[(n-1)*2+c],o[f],o[f+1],o[f+2],o[f+3],e,a,t)}}var h=s(i(u,"output",0));t?d(l,h):m(l,h,a)}for(var p in t)u[p]=t[p];return h(!0),{type:"eq",latency:0,tail:0,set:function(e){for(var t in e)"number"==typeof e[t]&&(u[t]=e[t]);h(!1)},process:function(e,t,a,n){for(var i=0;i<r.length;i++)b(r[i])||function(e,t,a,r,n){for(var i,l,o=e.c,s=e.s,u=o[0],c=o[1],f=o[2],m=o[3],d=o[4],h=o[15],p=s[0],v=s[1],g=s[2],y=s[3],b=r;b<n;b++)h>0&&(0==--h?(u=o[5],c=o[6],f=o[7],m=o[8],d=o[9]):(u+=o[10],c+=o[11],f+=o[12],m+=o[13],d+=o[14])),l=u*(i=t[b])+p,p=c*i-m*l+v+1e-20-1e-20,v=f*i-d*l,t[b]=l,l=u*(i=a[b])+g,g=c*i-m*l+y+1e-20-1e-20,y=f*i-d*l,a[b]=l;o[0]=u,o[1]=c,o[2]=f,o[3]=m,o[4]=d,o[15]=h,s[0]=p,s[1]=v,s[2]=g,s[3]=y}(r[i],e,t,a,n);if(0!==l[3]||1!==l[0]){for(var o=l[0],s=l[3],u=a;u<n;u++)s>0&&(o=0==--s?l[1]:o+l[2]),e[u]*=o,t[u]*=o;l[0]=o,l[3]=s}},reduction:function(){return 0},level:function(){return-1/0},reset:function(){for(var e=0;e<r.length;e++){var t=r[e].s;t[0]=t[1]=t[2]=t[3]=0}}}}(a,g):"compressor"===t?function(e,t){var a,r=c(e),n=Math.round(10*e/1e3)+1,p=new Float32Array(n),v=new Float32Array(n),g=0,y={},b=-18,x=1,E=6,_=0,A=0,T=!1,C=1-Math.exp(-1/(.025*e)),I=1,D=!1,L=new Float64Array(5),R=new Float64Array(4),O=0,F=0,N=0,z=0,q=f(0),B=f(1),H=0,U=-1/0;function W(t){b=i(y,"threshold",-18),x=k(i(y,"ratio",3)),E=Math.max(0,i(y,"knee",6)),_=u(Math.max(.01,i(y,"attack",10)),e),A=u(Math.max(1,i(y,"release",120)),e),T=1===Math.round(i(y,"detector",0)),I=l(i(y,"link",100),0,100)/100;var n=i(y,"scLowCut",20);(D=n>20.5)&&h(3,n,0,.7071067811865476,e,L,0);var o=s(S(y)),c=l(i(y,"mix",100),0,100)/100;t?(d(q,o),d(B,c)):(m(q,o,r),m(B,c,r)),a&&(a.latency=P(y,e))}for(var G in a={type:"compressor",latency:0,tail:0,set:function(e){for(var t in e)"number"==typeof e[t]&&(y[t]=e[t]);W(!1)},process:function(e,t,r,i){for(var l=a.latency,u=q[0],c=q[3],f=B[0],m=B[3],d=I>=.999,h=r;h<i;h++){var y,k,S,P,W=e[h],G=t[h],$=W,K=G;if(D&&($=w(L,R,0,$),K=w(L,R,2,K)),T?(O+=($*$-O)*C+1e-20-1e-20,F+=(K*K-F)*C+1e-20-1e-20,y=Math.sqrt(O),k=Math.sqrt(F)):(y=$<0?-$:$,k=K<0?-K:K),d){var V=o(y>k?y:k);V>U&&(U=V);var Y=M(V,b,x,E);(N=Y<N?_*N+(1-_)*Y:A*N+(1-A)*Y)>-1e-9&&(N=0),z=N,P=S=0===N?1:s(N)}else{var j=y>k?y:k,X=y+(j-y)*I,Z=k+(j-k)*I,J=o(X),Q=o(Z);J>U&&(U=J),Q>U&&(U=Q);var ee=M(J,b,x,E),et=M(Q,b,x,E);(N=ee<N?_*N+(1-_)*ee:A*N+(1-A)*ee)>-1e-9&&(N=0),(z=et<z?_*z+(1-_)*et:A*z+(1-A)*et)>-1e-9&&(z=0),S=0===N?1:s(N),P=0===z?1:s(z)}N<H&&(H=N),z<H&&(H=z),c>0&&(u=0==--c?q[1]:u+q[2]),m>0&&(f=0==--m?B[1]:f+B[2]);var ea=W,er=G;if(l>0){var en=g-l;en<0&&(en+=n),p[g]=W,v[g]=G,ea=p[en],er=v[en],++g===n&&(g=0)}var ei=1===f?S*u:1-f+f*S*u,el=1===f?P*u:1-f+f*P*u;e[h]=1===ei?ea:ea*ei,t[h]=1===el?er:er*el}q[0]=u,q[3]=c,B[0]=f,B[3]=m},reduction:function(){var e=H;return H=0,e},level:function(){var e=U;return U=-1/0,e<=-200?-1/0:e},reset:function(){p.fill(0),v.fill(0),g=0,R.fill(0),O=F=0,N=z=0,H=0,U=-1/0}},t)y[G]=t[G];return W(!0),a}(a,g):"gate"===t?function(e,t){var a,r=Math.round(10*e/1e3)+1,n=new Float32Array(r),l=new Float32Array(r),c=0,f={},m=-45,d=-40,p=20,v=3,g=0,y=0,b=0,x=!1,M=!1,k=new Float64Array(5),S=new Float64Array(5),_=new Float64Array(8),A=Math.exp(-1/(.005*e)),T=0,C=!1,I=0,D=0,L=0,R=-1/0;function O(){m=i(f,"threshold",-45),d=Math.min(0,i(f,"range",-40)),p=Math.max(1,i(f,"ratio",20)),v=Math.max(0,i(f,"hysteresis",3)),g=u(Math.max(.01,i(f,"attack",1)),e),y=u(Math.max(1,i(f,"release",150)),e),b=Math.round(Math.max(0,i(f,"hold",50))*e/1e3);var t=i(f,"scLowCut",20),r=i(f,"scHighCut",2e4);x=t>20.5,M=r<19999.5&&r<.49*e,x&&h(3,t,0,.7071067811865476,e,k,0),M&&h(4,r,0,.7071067811865476,e,S,0),a&&(a.latency=P(f,e))}for(var F in a={type:"gate",latency:0,tail:0,set:function(e){for(var t in e)"number"==typeof e[t]&&(f[t]=e[t]);O()},process:function(e,t,i,u){for(var f=a.latency,h=i;h<u;h++){var P=e[h],O=t[h],F=P,N=O;x&&(F=w(k,_,0,F),N=w(k,_,2,N)),M&&(F=w(S,_,4,F),N=w(S,_,6,N));var z=F<0?-F:F,q=N<0?-N:N;q>z&&(z=q);var B=o(T=z>T?z:T*A+1e-20-1e-20);B>R&&(R=B),B>=m?(C=!0,I=b):C&&B<m-v&&(I>0?I--:C=!1);var H=C?0:p>=20?d:E(B,m,d,p);(D=H>D?g*D+(1-g)*H:y*D+(1-y)*H)>-1e-9&&(D=0),D<L&&(L=D);var U=P,W=O;if(f>0){var G=c-f;G<0&&(G+=r),n[c]=P,l[c]=O,U=n[G],W=l[G],++c===r&&(c=0)}if(0===D)e[h]=U,t[h]=W;else{var $=s(D);e[h]=U*$,t[h]=W*$}}},reduction:function(){var e=L;return L=D,e},level:function(){var e=R;return R=-1/0,e<=-200?-1/0:e},reset:function(){n.fill(0),l.fill(0),c=0,_.fill(0),T=0,C=!1,I=0,D=0,L=0,R=-1/0}},t)f[F]=t[F];return O(),a}(a,g):"deesser"===t?function(e,t){var a={},r=new Float64Array(5),n=new Float64Array(5),u=new Float64Array(8),c=-30,f=8,m=!1,d=!1,p=Math.exp(-1/(5e-4*e)),v=Math.exp(-1/(.04*e)),g=0,y=0,b=-1/0;function x(){var t=l(i(a,"freq",6500),1e3,.45*e);h(3,t,0,.7071067811865476,e,r,0),h(4,t,0,.7071067811865476,e,n,0),c=i(a,"threshold",-30),f=Math.max(0,i(a,"range",8)),m=1===Math.round(i(a,"mode",0)),d=i(a,"listen",0)>.5}for(var M in t)a[M]=t[M];return x(),{type:"deesser",latency:0,tail:0,set:function(e){for(var t in e)"number"==typeof e[t]&&(a[t]=e[t]);x()},process:function(e,t,a,i){for(var l=a;l<i;l++){var h=e[l],x=t[l],M=w(r,u,0,h),k=w(r,u,2,x),S=M<0?-M:M,P=k<0?-k:k;P>S&&(S=P);var E=o(g=S>g?p*g+(1-p)*S:v*g+(1-v)*S+1e-20-1e-20);E>b&&(b=E);var _=c-E;if(_>0&&(_=0),_<-f&&(_=-f),_<y&&(y=_),d){e[l]=M,t[l]=k;continue}var A=w(n,u,4,h),T=w(n,u,6,x);if(0!==_){var C=s(_);m?(e[l]=h*C,t[l]=x*C):(e[l]=A+(h-A)*C,t[l]=T+(x-T)*C)}}},reduction:function(){var e=y;return y=0,e},level:function(){var e=b;return b=-1/0,e<=-200?-1/0:e},reset:function(){u.fill(0),g=0,y=0,b=-1/0}}}(a,g):"limiter"===t?function(t,a){var r=c(t),n=_(t),u={},h=-1,p=60,v=e.makeLimiter(t,2,h,5,p),g=f(1),y=new Float32Array(n),b=new Float32Array(n),w=0,x=new Float32Array(n),M=new Float32Array(n),k=[new Float32Array(0),new Float32Array(0)],S=1;function P(a){var o=l(i(u,"ceiling",-1),-24,0),c=l(i(u,"release",60),1,5e3),f=s(i(u,"gain",0));if(a?d(g,f):m(g,f,r),o!==h||c!==p){h=o,p=c,v=e.makeLimiter(t,2,h,5,p);for(var k=0;k<n;k++){var S=w+k;S>=n&&(S-=n),x[k]=y[S],M[k]=b[S]}var P=[x,M];v.process(P,P,0,n,0)}}for(var E in a)u[E]=a[E];return h=NaN,P(!0),{type:"limiter",latency:n,tail:0,set:function(e){for(var t in e)"number"==typeof e[t]&&(u[t]=e[t]);P(!1)},process:function(e,t,a,r){k[0]=e,k[1]=t;for(var i=a;i<r;){for(var l=r-i<n?r:i+n,o=g[0],s=g[3],u=0,c=i;c<l;c++){s>0&&(o=0==--s?g[1]:o+g[2]);var f=1===o?e[c]:e[c]*o,m=1===o?t[c]:t[c]*o;e[c]=f,t[c]=m,x[u]=y[w],M[u]=b[w],y[w]=f,b[w]=m,++w===n&&(w=0),u++}g[0]=o,g[3]=s,v.process(k,k,i,l,i);for(var d=0;d<u;d++){var h=x[d]<0?-x[d]:x[d],p=M[d]<0?-M[d]:M[d];if(h>1e-4&&h>=p){var P=e[i+d]/x[d];P<S&&(S=P)}else if(p>1e-4){var E=t[i+d]/M[d];E<S&&(S=E)}}i=l}},reduction:function(){var e=S;return S=1,e>=1?0:o(e>0?e:1e-10)},level:function(){return-1/0},reset:function(){v.reset(),y.fill(0),b.fill(0),w=0,S=1}}}(a,g):"saturation"===t?function(t,a){var n=c(t),o=e.interpolator(4,24),u=function(e){var t=new Float64Array(96);t[48]=1;for(var a=1;a<4;a++)for(var r=e[a-1],n=0;n<24;n++)t[4*n+a]=r[23-n];return t}(o),h=o[0],p=o[1],v=o[2],g={},y=0,b=f(1),w=f(1),x=f(0),M=f(1),k=f(1),S=new Float64Array(48),P=new Float64Array(48),E=0,_=new Float64Array(256),A=new Float64Array(256),T=0,C=new Float32Array(24),I=new Float32Array(24),D=0,L=Math.exp(-2*Math.PI*1e3/t),R=Math.exp(-2*Math.PI*10/t),O=0,F=0,N=0,z=0,q=0,B=0;function H(e){y=Math.round(i(g,"type",0));var t=s(l(i(g,"drive",6),0,48)),a=1/Math.sqrt(t),r=l(i(g,"tone",0),-100,100)/100,o=l(i(g,"mix",100),0,100)/100,u=s(i(g,"output",0));e?(d(b,t),d(w,a),d(x,r),d(M,o),d(k,u)):(m(b,t,n),m(w,a,n),m(x,r,n),m(M,o,n),m(k,u,n))}function U(e){return 1===y?e>=0?Math.tanh(1.25*e)/1.25:Math.tanh(.8*e)/.8:2===y?e/Math.sqrt(1+e*e):Math.tanh(e)}function W(e,t,a){e[E]=a,e[E+24]=a;var r=E+1;24===r&&(r=0);for(var n=0,i=0,l=0,o=0;o<24;o++){var s=e[r+o];n+=s*h[o],i+=s*p[o],l+=s*v[o]}var c=T;t[c]=U(e[r+12-1]),t[c+128]=t[c],t[c+1]=U(n),t[c+1+128]=t[c+1],t[c+2]=U(i),t[c+2+128]=t[c+2],t[c+3]=U(l),t[c+3+128]=t[c+3];for(var f=c+128,m=t[f-48],d=0;d<24;d++){var g=f-4*d;m+=u[4*d+1]*t[g-1]+u[4*d+2]*t[g-2]+u[4*d+3]*t[g-3]}return m/4}for(var G in a)g[G]=a[G];return H(!0),{type:"saturation",latency:24,tail:0,set:function(e){for(var t in e)"number"==typeof e[t]&&(g[t]=e[t]);H(!1)},process:function(e,t,a,n){for(var i=a;i<n;i++){b[3]>0&&(b[3]--,b[0]=0===b[3]?b[1]:b[0]+b[2]),w[3]>0&&(w[3]--,w[0]=0===w[3]?w[1]:w[0]+w[2]),x[3]>0&&(x[3]--,x[0]=0===x[3]?x[1]:x[0]+x[2]),M[3]>0&&(M[3]--,M[0]=0===M[3]?M[1]:M[0]+M[2]),k[3]>0&&(k[3]--,k[0]=0===k[3]?k[1]:k[0]+k[2]);var l=e[i],o=t[i],s=b[0],u=W(S,_,l*s),c=W(P,A,o*s);if(24==++E&&(E=0),(T+=4)>=128&&(T=0),u*=w[0],c*=w[0],1===y){var f=u-N+R*z;N=u,z=f+1e-20-1e-20,u=f;var m=c-q+R*B;q=c,B=m+1e-20-1e-20,c=m}var d=x[0];if(O=u+L*(O-u)+1e-20-1e-20,F=c+L*(F-c)+1e-20-1e-20,0!==d){var h=Math.exp(6*d*r),p=1/h;u=O*p+(u-O)*h,c=F*p+(c-F)*h}var v=C[D],g=I[D];C[D]=l,I[D]=o,24==++D&&(D=0);var H=M[0],U=k[0];e[i]=0===H?v:(v+(u-v)*H)*U,t[i]=0===H?g:(g+(c-g)*H)*U}},reduction:function(){return 0},level:function(){return-1/0},reset:function(){S.fill(0),P.fill(0),_.fill(0),A.fill(0),C.fill(0),I.fill(0),E=0,T=0,D=0,O=F=N=z=q=B=0}}}(a,g):"width"===t?function(e,t){var a=c(e),r={},n=f(1),o=f(0),s=v();function u(t){var u=l(i(r,"width",100),0,200)/100,c=l(i(r,"balance",0),-100,100)/100,f=i(r,"monoBelow",0);y(s,f>0?3:-1,f>0?f:100,0,.7071067811865476,e,a,t),t?(d(n,u),d(o,c)):(m(n,u,a),m(o,c,a))}for(var h in t)r[h]=t[h];return u(!0),{type:"width",latency:0,tail:0,set:function(e){for(var t in e)"number"==typeof e[t]&&(r[t]=e[t]);u(!1)},process:function(e,t,a,r){var i=!b(s);if(i||0!==n[3]||1!==n[0]||0!==o[3]||0!==o[0]){for(var l=s.c,u=s.s,c=l[0],f=l[1],m=l[2],d=l[3],h=l[4],p=l[15],v=u[0],g=u[1],y=a;y<r;y++){n[3]>0&&(n[3]--,n[0]=0===n[3]?n[1]:n[0]+n[2]),o[3]>0&&(o[3]--,o[0]=0===o[3]?o[1]:o[0]+o[2]);var w=e[y],x=t[y],M=(w+x)*.5,k=(w-x)*.5;if(i){p>0&&(0==--p?(c=l[5],f=l[6],m=l[7],d=l[8],h=l[9]):(c+=l[10],f+=l[11],m+=l[12],d+=l[13],h+=l[14]));var S=c*k+v;v=f*k-d*S+g+1e-20-1e-20,g=m*k-h*S,k=S}k*=n[0];var P=o[0],E=P>0?1-P:1,_=P<0?1+P:1;e[y]=(M+k)*E,t[y]=(M-k)*_}i&&(l[0]=c,l[1]=f,l[2]=m,l[3]=d,l[4]=h,l[15]=p,u[0]=v,u[1]=g)}},reduction:function(){return 0},level:function(){return-1/0},reset:function(){s.s.fill(0)}}}(a,g):"delay"===t?function(e,t){var a,r=c(e),n=Math.max(1,Math.round(.05*e)),o=Math.ceil(2.05*e)+4,s=new Float32Array(o),u=new Float32Array(o),h=0,p={},v=f(1),g=f(.3),y=f(.25),b=!1,w=0,x=0,M=0,k=0,S=0,P=0,E=0,_=0;function T(t){var o=l(i(p,"time",250),1,2e3)*e/1e3,s=l(i(p,"feedback",30),0,95)/100,u=l(i(p,"mix",25),0,100)/100;b=i(p,"pingPong",0)>.5,w=Math.exp(-2*Math.PI*l(i(p,"lowCut",100),1,.45*e)/e),x=Math.exp(-2*Math.PI*l(i(p,"highCut",6e3),20,.45*e)/e),t?(d(v,o),d(g,s),d(y,u)):(m(v,o,n),m(g,s,r),m(y,u,r)),a&&(a.tail=A(p,e))}function C(e,t){for(var a=h-t;a<0;)a+=o;var r=Math.floor(a),n=a-r,i=r+1;return i===o&&(i=0),e[r]+(e[i]-e[r])*n}for(var I in a={type:"delay",latency:0,tail:0,set:function(e){for(var t in e)"number"==typeof e[t]&&(p[t]=e[t]);T(!1)},process:function(e,t,a,r){for(var n=a;n<r;n++){v[3]>0&&(v[3]--,v[0]=0===v[3]?v[1]:v[0]+v[2]),g[3]>0&&(g[3]--,g[0]=0===g[3]?g[1]:g[0]+g[2]),y[3]>0&&(y[3]--,y[0]=0===y[3]?y[1]:y[0]+y[2]);var i=v[0],l=C(s,i),c=C(u,i),f=w*(k+l-M);M=l,k=f+1e-20-1e-20;var m=w*(P+c-S);S=c,P=m+1e-20-1e-20;var d=E=f+x*(E-f)+1e-20-1e-20,p=_=m+x*(_-m)+1e-20-1e-20,A=g[0],T=e[n],I=t[n];b?(s[h]=(T+I)*.5+A*p,u[h]=A*d):(s[h]=T+A*d,u[h]=I+A*p),++h===o&&(h=0);var D=y[0];0!==D&&(e[n]=T+(d-T)*D,t[n]=I+(p-I)*D)}},reduction:function(){return 0},level:function(){return-1/0},reset:function(){s.fill(0),u.fill(0),h=0,M=k=S=P=E=_=0}},t)p[I]=t[I];return T(!0),a.tail=A(p,e),a}(a,g):function(e,t){var a,r=c(e),n=e/29761;function o(e){return new Float32Array(Math.ceil(e*n*1.5)+2*Math.ceil(16*n)+4)}for(var s=new Float32Array(Math.ceil(.25*e)+2),u=0,h=0,p=[],v=new Int32Array(4),g=new Int32Array(4),y=0;y<4;y++)p.push(o(T[y]));for(var b=[],w=new Int32Array(8),x=new Int32Array(8),M=0;M<8;M++)b.push(o(I[M]));var k=[266,2974,1913,1996,1990,187,1066],S=[353,3627,1228,2673,2111,335,121],P=new Int32Array(7),E=new Int32Array(7),_={},A=.5,L=.3,R=16*n,O=0,F=2*Math.PI*.9/e,N=Math.max(1,Math.round(10*e)),z=0,q=0,B=0,H=0,U=0,W=0,G=0,$=0,K=f(.2);function V(t){for(var o=.5+l(i(_,"size",60),0,100)/100,s=0;s<4;s++)v[s]=Math.max(1,Math.round(T[s]*n*o));for(var u=0;u<8;u++)w[u]=Math.max(1,Math.round(I[u]*n*o));for(var c=0;c<7;c++)P[c]=Math.max(0,Math.round(k[c]*n*o)),E[c]=Math.max(0,Math.round(S[c]*n*o));h=Math.round(l(i(_,"preDelay",20),0,250)*e/1e3),A=Math.min(.9995,Math.pow(10,-(21589*o/29761*3)/(4*l(i(_,"decay",1.8),.1,30)))),L=l(i(_,"damping",40),0,100)/100*.9,q=Math.exp(-2*Math.PI*l(i(_,"lowCut",120),1,.45*e)/e),B=Math.exp(-2*Math.PI*l(i(_,"highCut",9e3),20,.45*e)/e);var f=l(i(_,"mix",20),0,100)/100;t?d(K,f):m(K,f,r),a&&(a.tail=D(_,e))}function Y(e,t){for(var a=b[e],r=x[e]-1-t;r<0;)r+=a.length;return a[r]}for(var j in a={type:"reverb",latency:0,tail:0,set:function(e){for(var t in e)"number"==typeof e[t]&&(_[t]=e[t]);V(!1)},process:function(e,t,a,r){for(var n=a;n<r;n++){K[3]>0&&(K[3]--,K[0]=0===K[3]?K[1]:K[0]+K[2]);var i=e[n],l=t[n],o=(i+l)*.5;s[u]=o;var c=u-h;c<0&&(c+=s.length);var f=s[c];++u===s.length&&(u=0);var m=q*(U+f-H);H=f,U=m+1e-20-1e-20;for(var d=W=m+B*(W-m)+1e-20-1e-20,y=0;y<4;y++){var M=p[y],k=M.length,S=g[y]-v[y];S<0&&(S+=k);var _=M[S],T=C[y],I=d+T*_;M[g[y]]=I,d=_-T*I,g[y]++,g[y]===k&&(g[y]=0)}var D=Y(3,w[3]-1),V=Y(7,w[7]-1);++z>=N&&(z-=N);for(var j=R*Math.sin(O=F*z),X=R*Math.cos(O),Z=0;Z<2;Z++){for(var J,Q=4*Z,ee=d+A*(0===Z?V:D),et=b[Q],ea=et.length,er=w[Q]+(0===Z?j:X),en=x[Q]-er;en<0;)en+=ea;var ei=Math.floor(en),el=en-ei,eo=ei+1;eo===ea&&(eo=0);var es=et[ei]+(et[eo]-et[ei])*el,eu=ee-.7*es;et[x[Q]]=eu+1e-20-1e-20;var ec=es+.7*eu;x[Q]++,x[Q]===ea&&(x[Q]=0);var ef=b[Q+1],em=ef.length,ed=x[Q+1]-w[Q+1];ed<0&&(ed+=em);var eh=ef[ed];ef[x[Q+1]]=ec,x[Q+1]++,x[Q+1]===em&&(x[Q+1]=0);var ep=(0===Z?G=eh+L*(G-eh)+1e-20-1e-20:$=eh+L*($-eh)+1e-20-1e-20)*A,ev=b[Q+2],eg=ev.length,ey=x[Q+2]-w[Q+2];ey<0&&(ey+=eg);var eb=ev[ey],ew=ep+.5*eb;ev[x[Q+2]]=ew+1e-20-1e-20;var ex=eb-.5*ew;x[Q+2]++,x[Q+2]===eg&&(x[Q+2]=0);var eM=b[Q+3];eM[x[Q+3]]=ex,x[Q+3]++,x[Q+3]===eM.length&&(x[Q+3]=0)}var ek=.6*(Y(5,P[0])+Y(5,P[1])-Y(6,P[2])+Y(7,P[3])-Y(1,P[4])-Y(2,P[5])-Y(3,P[6])),eS=.6*(Y(1,E[0])+Y(1,E[1])-Y(2,E[2])+Y(3,E[3])-Y(5,E[4])-Y(6,E[5])-Y(7,E[6])),eP=K[0];0!==eP&&(e[n]=i+(ek-i)*eP,t[n]=l+(eS-l)*eP)}},reduction:function(){return 0},level:function(){return-1/0},reset:function(){s.fill(0);for(var e=0;e<4;e++)p[e].fill(0);for(var t=0;t<8;t++)b[t].fill(0);u=0,g.fill(0),x.fill(0),H=U=W=G=$=0,O=0,z=0},clock:function(e){var t=Math.round(e)%N;z=t<0?t+N:t}},t)_[j]=t[j];return V(!0),a.tail=D(_,e),a}(a,g)}return e||(t=[]),{types:t,spectrumBins:1024,makeProcessor:L,makeChain:function(e,t){for(var a=c(e),r=Math.max(1,Math.round(a/2)),n=0,i=[],l=null,o=1,s=0,u=0,f=new Float32Array(256),m=new Float32Array(256),d=0,h=0,p=0,v=0,g=0,y=0,b=null,w=!1,x=new Float32Array(2048),M=0,k=0,S=new Float64Array(2048),P=new Float64Array(2048),E=new Float64Array(2048),A=0;A<2048;A++)E[A]=.5-.5*Math.cos(2*Math.PI*A/2048);function T(t,a){for(var r=t&&t.inserts?t.inserts:[],n=function(t,a){for(var r=[],n=t&&t.inserts?t.inserts:[],i=0;i<n.length;i++){var l=n[i],o=function(e,t,a){for(var r=0;r<e.length;r++)if(e[r].id===t&&e[r].type===a&&!e[r].leaving)return e[r];return null}(a,l.id,l.type);if(o){o.processor.set(l.params),r.push(o);continue}var s=L(l.type,e,l.params);s&&r.push(function(t,a){var r,n=(r=t.type,("compressor"===r||"gate"===r?Math.round(10*e/1e3):"limiter"===r?_(e):24*("saturation"===r))+1),i=!1!==t.on;return{id:t.id,type:t.type,on:i,running:i,processor:a,ringL:new Float32Array(n),ringR:new Float32Array(n),ringAt:0,amount:+!!i,dir:0,leaving:!1}}(l,s))}return r}(t,i.concat(l||[])),o=0;o<n.length;o++){for(var u,c,f=!0,m=0;m<r.length;m++)r[m].id===n[o].id&&(f=!1!==r[m].on);a?(n[o].on=f,n[o].running=f,n[o].amount=+!!f,n[o].dir=0):(u=n[o],c=f,(u.on!==c||0!==u.dir)&&(u.on=c,c?(u.running||(!function(e){e.processor.reset();var t=e.processor.latency;if(!(t<=0)){for(var a=e.ringL.length,r=new Float32Array(t),n=new Float32Array(t),i=0;i<t;i++){var l=e.ringAt-t+i;l<0&&(l+=a),r[i]=e.ringL[l],n[i]=e.ringR[l]}e.processor.process(r,n,0,t)}}(u),u.running=!0),u.dir=1):u.dir=-1))}if(a){i=n;return}for(var d=[],h=0;h<i.length;h++)i[h].leaving||d.push(i[h]);for(var p=!1,v=0;v<n.length;v++)!C(d,n[v])&&n[v].processor.latency>0&&(p=!0);for(var g=0;g<d.length;g++)!C(n,d[g])&&d[g].processor.latency>0&&(p=!0);if(null===l&&!p&&function(e,t){for(var a=0,r=0;r<t.length;r++){for(var n=-1,i=0;i<e.length;i++)e[i]===t[r]&&(n=i);if(!(n<0)){if(n<a)return!1;a=n}}return!0}(d,n)){for(var y=[],b=0,w=0;w<i.length;w++){for(var x=i[w],M=!1,k=0;k<n.length;k++)n[k]===x&&(M=!0);if(M){for(;b<n.length&&n[b]!==x;)C(i,n[b])||I(n[b],y),b++;y.push(x),b++}else!x.leaving&&(x.leaving=!0,x.running&&(x.dir=-1)),x.running&&y.push(x)}for(;b<n.length;)C(i,n[b])||I(n[b],y),b++;i=y;return}l=n,s=-1}function C(e,t){for(var a=0;a<e.length;a++)if(e[a]===t)return!0;return!1}function I(e,t){e.on&&(e.amount=0,e.dir=1,e.running=!0),t.push(e)}function D(){for(var e=l||i,t=[],a=0;a<e.length;a++)e[a].leaving||t.push(e[a]);return t}function R(){for(var e=D(),t=0,a=0;a<e.length;a++)t+=e[a].processor.latency;return t}function O(e,t,a,r,n,i,l,o){for(var s=e.processor.latency,u=e.ringL,c=e.ringR,f=u.length,m=e.ringAt,d=r;d<n;d++){u[m]=t[d],c[m]=a[d];var h=m-s;h<0&&(h+=f);var p=u[h],v=c[h];++m===f&&(m=0),null!==i&&null!==l?(i[o+d-r]=p,l[o+d-r]=v):(t[d]=p,a[d]=v)}e.ringAt=m}function F(e,t,a,r){for(var n=M,i=a;i<r;i++)x[n]=(e[i]+t[i])*.5,2048==++n&&(n=0);M=n,k+=r-a}function N(e,t,r,n,l){var o=null!==b;o&&""===b&&!w&&F(t,r,n,l);for(var s=0;s<e.length;s++){var u=e[s];o&&!w&&b===u.id&&F(t,r,n,l),function e(t,r,n,i,l){if(0===t.dir){if(t.running){var o=t.ringL,s=t.ringR,u=o.length;if(u>1){for(var c=t.ringAt,d=i;d<l;d++)o[c]=r[d],s[c]=n[d],++c===u&&(c=0);t.ringAt=c}t.processor.process(r,n,i,l)}else O(t,r,n,i,l,null,null,0);return}for(var h=1/a,p=i;p<l&&0!==t.dir;){var v=l-p<256?l:p+256;O(t,r,n,p,v,f,m,0),t.processor.process(r,n,p,v);for(var g=t.amount,y=t.dir,b=p;b<v;b++){0!==y&&((g+=y*h)>=1?(g=1,y=0):g<=0&&(g=0,y=0));var w=f[b-p],x=m[b-p];r[b]=w+(r[b]-w)*g,n[b]=x+(n[b]-x)*g}t.amount=g,t.dir=y,p=v,0===y&&0===g&&(t.running=!1)}p<l&&e(t,r,n,p,l)}(u,t,r,n,l),o&&w&&b===u.id&&F(t,r,n,l)}o&&""===b&&w&&F(t,r,n,l);for(var c=!1,d=0;d<e.length;d++)e[d].leaving&&!e[d].running&&(c=!0);if(c&&e===i){for(var h=[],p=0;p<i.length;p++)i[p].leaving&&!i[p].running||h.push(i[p]);i=h}}function z(e,t,a,n){for(var i=1/r,c=o,f=s,m=a;m<n;m++){if(f>0&&u>0){u--,e[m]=0,t[m]=0;continue}0!==f&&((c+=f*i)<=1e-12?(c=0,f<0&&null===l&&(f=0)):c>=1&&(c=1,f=0)),1!==c&&(e[m]*=c,t[m]*=c)}o=c,s=f}function q(e,t){for(var a=n+t,r=0;r<e.length;r++){var i=e[r].processor;i.clock&&i.clock(a)}}return T(t,!0),{latency:R,tail:function(){for(var e=D(),t=0,a=0;a<e.length;a++)e[a].on&&(t+=e[a].processor.tail);return t},process:function(e,t,a,c){for(var f=a;f<c;){if(null!==l){var m=Math.ceil(o*r-1e-9),b=m>0&&c-f>m?f+m:c;if(o>0)0===s&&(s=-1),q(i,f-a),N(i,e,t,f,b),z(e,t,f,b);else for(var w=f;w<b;w++)e[w]=0,t[w]=0;if(0===o){for(var x=0;x<i.length;x++)C(l,i[x])||(i[x].running=!1);i=l,l=null;for(var M=0;M<i.length;M++)i[M].amount=+!!i[M].on,i[M].dir=0,i[M].running=i[M].on;s=1,u=R()}f=b;continue}q(i,f-a),N(i,e,t,f,c),(0!==s||1!==o)&&z(e,t,f,c),f=c}for(var k=d,S=h,P=0,E=0,_=0,A=a;A<c;A++){var T=e[A],I=t[A],D=T<0?-T:T,L=I<0?-I:I;D>k&&(k=D),L>S&&(S=L),P+=T*T,E+=I*I,_+=T*I}d=k,h=S,p+=P,v+=E,g+=_,y+=c-a,n+=c-a},set:function(e,t){for(var a=D(),r=0;r<a.length;r++)if(a[r].id===e)return a[r].processor.set(t),!0;return!1},replace:function(e){T(e,!1)},meters:function(){for(var e={},t={},a=D(),r=0;r<a.length;r++){var n=a[r].running;e[a[r].id]=n&&a[r].on?a[r].processor.reduction():0,t[a[r].id]=n&&a[r].on?a[r].processor.level():-1/0}var i=Math.sqrt(p*v),l={peakL:d,peakR:h,rmsL:y>0?Math.sqrt(p/y):0,rmsR:y>0?Math.sqrt(v/y):0,corr:i>0?g/i:0,gr:e,level:t};return d=0,h=0,p=0,v=0,g=0,y=0,l},probe:function(e,t){(e!==b||t!==w)&&(x.fill(0),k=0),b=e,w=t},spectrum:function(e){if(null===b||0===k)return!1;k=0;for(var t=0;t<2048;t++){var a=M+t;a>=2048&&(a-=2048),S[t]=x[a]*E[t],P[t]=0}!function(e,t){for(var a=e.length,r=1,n=0;r<a;r++){for(var i=a>>1;n&i;i>>=1)n^=i;if(r<(n^=i)){var l=e[r];e[r]=e[n],e[n]=l;var o=t[r];t[r]=t[n],t[n]=o}}for(var s=2;s<=a;s<<=1)for(var u=-2*Math.PI/s,c=Math.cos(u),f=Math.sin(u),m=0;m<a;m+=s)for(var d=1,h=0,p=0;p<s/2;p++){var v=m+p,g=v+s/2,y=e[g]*d-t[g]*h,b=e[g]*h+t[g]*d;e[g]=e[v]-y,t[g]=t[v]-b,e[v]+=y,t[v]+=b;var w=d*c-h*f;h=d*f+h*c,d=w}}(S,P);for(var r=.001953125,n=e.length<1024?e.length:1024,i=0;i<n;i++){var l=Math.sqrt(S[i]*S[i]+P[i]*P[i])*r;e[i]=l>1e-10?20*Math.log10(l):-200}return!0},reset:function(){n=0;for(var e=i.concat(l||[]),t=0;t<e.length;t++)e[t].processor.reset(),e[t].ringL.fill(0),e[t].ringR.fill(0),e[t].ringAt=0;d=0,h=0,p=0,v=0,g=0,y=0,x.fill(0),k=0},clock:function(e){n=Math.round(e)}}},response:function(e,t,a,r,n,o){var s=r.length<n.length?r.length:n.length;if("eq"===e)return function(e,t,a,r,n){for(var l=new Float64Array(8),o=new Float64Array(5),s=a.length<r.length?a.length:r.length,u=n?0:i(e,"output",0),c=0;c<s;c++)r[c]=u;for(var f=1;f<=8;f++)if(!n||f===n){x(e,f,l);for(var m=0;m<2;m++){var d=4*m;if(!(l[d]<0)){h(l[d],l[d+1],l[d+2],l[d+3],t,o,0);for(var v=0;v<s;v++)r[v]+=p(o,0,a[v],t)}}}return r}(t||{},a,r,n,o);if("deesser"===e){var u=new Float64Array(5);h(3,l(i(t,"freq",6500),1e3,.45*a),0,.7071067811865476,a,u,0);for(var c=0;c<s;c++)n[c]=p(u,0,r[c],a);return n}for(var f=0;f<s;f++)n[f]=0;return n},curve:function(e,t,a){if("compressor"===e){var r=t||{};return a+M(a,i(r,"threshold",-18),k(i(r,"ratio",3)),Math.max(0,i(r,"knee",6)))+S(r)}if("gate"===e){var n=t||{};return a+E(a,i(n,"threshold",-45),Math.min(0,i(n,"range",-40)),Math.max(1,i(n,"ratio",20)))}return a},latency:function(e,t){for(var a,r,i=0,l=e&&e.inserts?e.inserts:[],o=0;o<l.length;o++)n(l[o].type)&&(i+=(a=l[o].type,r=l[o].params,"compressor"===a||"gate"===a?P(r||{},t):"limiter"===a?_(t):24*("saturation"===a)));return i},tail:function(e,t){for(var a,r,i=0,l=e&&e.inserts?e.inserts:[],o=0;o<l.length;o++)!1!==l[o].on&&n(l[o].type)&&(i+=(a=l[o].type,r=l[o].params,"delay"===a?A(r||{},t):"reverb"===a?D(r||{},t):0));return i}}}],753240),e.s(["soundCore",0,function(){function e(e){return e>0?-.691+10*Math.log10(e):-1/0}function t(e){return Math.pow(10,(e+.691)/10)}function a(e){var t=new Float64Array(10),a=.7071752369554196,r=Math.tan(1681.974450955533*Math.PI/e),n=1+r/.7071752369554196+r*r;return t[0]=(1.5848647011308556+1.2587209302325617*r/a+r*r)/n,t[1]=2*(r*r-1.5848647011308556)/n,t[2]=(1.5848647011308556-1.2587209302325617*r/a+r*r)/n,t[3]=2*(r*r-1)/n,t[4]=(1-r/a+r*r)/n,a=.5003270373238773,n=1+(r=Math.tan(38.13547087602444*Math.PI/e))/a+r*r,t[5]=1,t[6]=-2,t[7]=1,t[8]=2*(r*r-1)/n,t[9]=(1-r/a+r*r)/n,t}function r(e){for(var t=1,a=1,r=e*e/4,n=1;n<80&&(a*=r/(n*n),t+=a,!(a<1e-17*t));n++);return t}function n(e,t){for(var a=e*t/2,n=r(6.76),i=[],l=1;l<e;l++){for(var o=new Float64Array(t),s=0,u=0;u<t;u++){var c=e*u+l,f=(c-a)/e,m=0===f?1:Math.sin(Math.PI*f)/(Math.PI*f),d=(c-a)/a,h=r(6.76*Math.sqrt(Math.max(0,1-d*d)))/n;o[t-1-u]=m*h,s+=m*h}for(var p=0;p<t;p++)o[p]/=s;i.push(o)}return i}return{kWeighting:a,interpolator:n,lufs:e,makeMeter:function(e,t){for(var r=a(e),i=r[0],l=r[1],o=r[2],s=r[3],u=r[4],c=r[5],f=r[6],m=r[7],d=r[8],h=r[9],p=Math.round(.1*e),v=n(4,24),g=new Float64Array(4*t),y=[],b=0;b<t;b++)y.push(new Float32Array(48));var w=0,x=0,M=0,k=0,S=0;function P(e,t,a,r,n){for(var p=4*e,b=g[p],w=g[p+1],x=g[p+2],P=g[p+3],E=y[e],_=n,A=0,T=k,C=S,I=a;I<r;I++){var D=t[I],L=i*D+b;b=l*D-s*L+w,w=o*D-u*L;var R=c*L+x;x=f*L-d*R+P,P=m*L-h*R,A+=R*R;var O=D<0?-D:D;O>C&&(C=O),O>T&&(T=O),E[_]=D,E[_+24]=D,24==++_&&(_=0);var F=E[_+12-1],N=E[_+12];if(F<0&&(F=-F),N<0&&(N=-N),(F>N?F:N)>=.4*T)for(var z=0;z<3;z++){for(var q=v[z],B=0,H=0;H<24;H++)B+=E[_+H]*q[H];B<0&&(B=-B),B>T&&(T=B)}}g[p]=b,g[p+1]=w,g[p+2]=x,g[p+3]=P,M+=A,k=T,S=C}return{hop:p,push:function(e,a,r,n){for(var i=a;i<r;){for(var l=r-i<p-x?r-i:p-x,o=0;o<t;o++)P(o,e[o<e.length?o:e.length-1],i,i+l,w);w=(w+l)%24,x+=l,i+=l,x===p&&(n(M/p,k,S),x=0,M=0,k=0,S=0)}},finish:function(){for(var e=new Float32Array(12),a=M,r=x,n=g.slice(0),i=0;i<t;i++)P(i,e,0,12,w);return w=(w+12)%24,M=a,x=r,g.set(n),{truePeak:k,samplePeak:S}},reset:function(){for(var e=0;e<g.length;e++)g[e]=0;for(var a=0;a<t;a++)y[a].fill(0);w=0,x=0,M=0,k=0,S=0}}},makeLimiter:function(e,t,a,r,i){for(var l=n(4,24),o=Math.pow(10,(a-.1)/20),s=Math.max(1,Math.round(e*r/1e3)),u=s+12,c=1-Math.exp(-1/(e*i/1e3)),f=1-Math.exp(-1/(.4*e)),m=[],d=[],h=0;h<t;h++)m.push(new Float32Array(48)),d.push(new Float32Array(u));var p=0,v=0,g=new Float32Array(s+1),y=0,b=2*s+2,w=new Float64Array(b),x=new Float32Array(b),M=0,k=0,S=new Float32Array(s),P=0,E=0,_=0,A=1,T=1,C=0,I=1,D=0,L=0;function R(){for(var e=0;e<t;e++)m[e].fill(0),d[e].fill(0);g.fill(1),S.fill(1),E=s,p=0,v=0,y=0,P=0,M=0,k=0,_=0,A=1,T=1,C=0,I=1,D=0,L=0}return R(),{latency:u,process:function(e,a,r,n,i){for(var h=e.length-1,R=r;R<n;R++){var O,F=0,N=p+1;for(24===N&&(N=0),O=0;O<t;O++){var z=e[O<h?O:h][R],q=m[O];q[p]=z,q[p+24]=z;var B=q[N+12-1],H=q[N+12];if(B<0&&(B=-B),H<0&&(H=-H),B>F&&(F=B),(B>H?B:H)>=.4*o)for(var U=0;U<3;U++){for(var W=l[U],G=0,$=0;$<24;$++)G+=q[N+$]*W[$];G<0&&(G=-G),G>F&&(F=G)}}p=N;for(var K=F>o?o/F:1;k>0&&x[(M+k-1)%b]>=K;)k--;var V=(M+k)%b;for(w[V]=_,x[V]=K,k++;w[M]<_-2*s;)M=(M+1)%b,k--;var Y=x[M];E+=Y-S[P],S[P]=Y,++P===s&&(P=0);var j=E/s;g[y]=K,++y>s&&(y=0);var X=g[y],Z=j<X?j:X;Z>1&&(Z=1),T=Z<T?Z:T+(Z-T)*c;var J=1-.8*(C+=(1-T-C)*f);(A=T<J?T:J)<I&&(I=A),A<.8913&&D++,L++,_++;var Q=i+(R-r);for(O=0;O<t;O++){var ee=d[O],et=e[O<h?O:h][R],ea=ee[v];ee[v]=et,O<a.length&&(a[O][Q]=ea*A)}++v===u&&(v=0)}},stats:function(){return{minGain:I,reduced:D,total:L}},reset:R}},windowLufs:function(t,a,r){if(a+1<r)return-1/0;for(var n=0,i=a-r+1;i<=a;i++)n+=t[i];return e(n/r)},integrated:function(a,r){var n,i,l=t(-70),o=0,s=0;for(n=3;n<r;n++)(i=(a[n-3]+a[n-2]+a[n-1]+a[n])/4)>l&&(o+=i,s++);if(0===s)return-1/0;var u=o/s*.1,c=0,f=0;for(n=3;n<r;n++)(i=(a[n-3]+a[n-2]+a[n-1]+a[n])/4)>l&&i>u&&(c+=i,f++);return f>0?e(c/f):-1/0},range:function(a,r){for(var n=t(-70),i=[],l=0,o=0;o<r;o++)l+=a[o],o>=30&&(l-=a[o-30]),o>=29&&l/30>n&&i.push(l/30);if(i.length<2)return 0;for(var s=0,u=0;u<i.length;u++)s+=i[u];for(var c=s/i.length*.01,f=[],m=0;m<i.length;m++)i[m]>c&&f.push(i[m]);if(f.length<2)return 0;f.sort(function(e,t){return e-t});var d=f[Math.round((f.length-1)*.1)];return e(f[Math.round((f.length-1)*.95)])-e(d)}}}],857756)},482671,e=>{"use strict";var t=e.i(753240);let a=(0,e.i(857756).soundCore)(),r=e=>e>0?20*Math.log10(e):-1/0,n=e=>10**(e/20);function i(e,t,n,i){let l=-1/0,o=-1/0,s=0,u=0;for(let a=0;a<t;a++)s+=e[a],u+=e[a],a>=30&&(s-=e[a-30]),a>=4&&(u-=e[a-4]),a>=29&&s/30>l&&(l=s/30),a>=3&&u/4>o&&(o=u/4);return{integrated:a.integrated(e,t),shortTermMax:l>0?a.lufs(l):-1/0,momentaryMax:o>0?a.lufs(o):-1/0,range:a.range(e,t),truePeakDb:r(n),samplePeakDb:r(i),seconds:t/10}}class l extends Error{constructor(){super("Cancelled."),this.name="MeasureCancelled"}}let o=null;function s(e){let t="u">typeof performance?performance.now():0;return async()=>{if(e?.aborted||!(("u">typeof performance?performance.now():0)-t<12)&&(await new Promise(e=>setTimeout(e,0)),t="u">typeof performance?performance.now():0,e?.aborted))throw new l}}async function u({channels:e,sampleRate:t,gainDb:l=0,limiterCeilingDb:o=null,signal:c,onProgress:f}){let m=e[0]?.length??0,d=Math.max(1,e.length),h=a.makeMeter(t,d),p=null===o?null:a.makeLimiter(t,d,o,5,60),v=[],g=0,y=0,b=(e,t,a)=>{v.push(e),t>g&&(g=t),a>y&&(y=a)},w=n(l),x=1===w&&!p,M=10*h.hop,k=x?[]:e.map(()=>new Float32Array(M)),S=s(c);for(let t=0;t<m;t+=M){let a=Math.min(m,t+M);if(x)h.push(e,t,a,b);else{let r=a-t;for(let a=0;a<d;a++){let n=e[a],i=k[a];for(let e=0;e<r;e++)i[e]=n[t+e]*w}p&&p.process(k,k,0,r,0),h.push(k,0,r,b)}f?.(a/Math.max(1,m)),await S()}if(p){let t=e.map(()=>new Float32Array(p.latency));p.process(t,t,0,p.latency,0),h.push(t,0,p.latency,b)}let P=h.finish();P.truePeak>g&&(g=P.truePeak),P.samplePeak>y&&(y=P.samplePeak);let E=p?.stats();return{...i(v,v.length,g,y),seconds:m/t,limiterDb:E?r(E.minGain):0,limiterShare:E&&E.total>0?E.reduced/E.total:0}}async function c({channels:e,sampleRate:t,gainDb:i=0,limiterCeilingDb:l=null,signal:o}){let u=e[0]?.length??0,f=n(i);if(0===u||1===f&&null===l)return{limiterDb:0,limiterShare:0};let m=s(o),d=Math.round(t);if(null===l){for(let t=0;t<u;t+=d){let a=Math.min(u,t+d);for(let r of e)for(let e=t;e<a;e++)r[e]*=f;await m()}return{limiterDb:0,limiterShare:0}}let h=a.makeLimiter(t,e.length,l,5,60),p=h.latency,v=e.map(()=>new Float32Array(d)),g=e.map(()=>new Float32Array(d)),y=(t,a)=>{let r=Math.max(0,p-a);for(let n=0;n<e.length;n++){let i=e[n],l=g[n];for(let e=r;e<t;e++){let t=a+e-p;t<u&&(i[t]=l[e])}}};for(let t=0;t<u;t+=d){let a=Math.min(u,t+d)-t;for(let r=0;r<e.length;r++){let n=e[r],i=v[r];for(let e=0;e<a;e++)i[e]=n[t+e]*f}h.process(v,g,0,a,0),y(a,t),await m()}for(let e of v)e.fill(0);for(let e=0;e<p;e+=d){let t=Math.min(p-e,d);h.process(v,g,0,t,0),y(t,u+e)}let b=h.stats();return{limiterDb:r(b.minGain),limiterShare:b.total>0?b.reduced/b.total:0}}async function f({channels:e,sampleRate:t,signal:r,onProgress:n}){let i=e[0]?.length??0,l=a.makeMeter(t,Math.max(1,e.length)),o=new Float64Array(Math.floor(i/l.hop)),u=0,c=0,m=0,d=(e,t,a)=>{o[u++]=e,t>c&&(c=t),a>m&&(m=a)},h=s(r),p=10*l.hop;for(let t=0;t<i;t+=p){let a=Math.min(i,t+p);l.push(e,t,a,d),n?.(a/Math.max(1,i)),await h()}let v=l.finish();return v.truePeak>c&&(c=v.truePeak),v.samplePeak>m&&(m=v.samplePeak),{energies:o.subarray(0,u),truePeak:c,samplePeak:m}}e.s(["LIMITER_LOOKAHEAD_MS",0,5,"LIMITER_RELEASE_MS",0,60,"MeasureCancelled",0,l,"applyMasterInPlace",0,c,"core",0,a,"energiesOf",0,f,"fromDb",0,n,"kernel",0,function(){return o??=(0,t.chainCore)(a)},"measureProgramme",0,u,"pacer",0,s,"stretchLoudness",0,function(e,t,r){let n=Math.max(0,Math.min(e.length,Math.floor(t))),i=Math.max(n,Math.min(e.length,Math.ceil(r))),l=e.subarray(n,i),o=-1/0,s=0,u=10**(-69.309/10);for(let e=0;e<l.length;e++)if(l[e]>u&&s++,e>=3){let t=(l[e-3]+l[e-2]+l[e-1]+l[e])/4;t>o&&(o=t)}let c=a.integrated(l,l.length);if(!Number.isFinite(c)&&l.length>0){let e=0;for(let t=0;t<l.length;t++)e+=l[t];c=a.lufs(e/l.length),o=Math.max(o,e/l.length)}return{loudness:c,momentary:o>0?a.lufs(o):-1/0,seconds:s/10}},"summarise",0,i,"toDb",0,r])},386817,e=>{"use strict";var t=e.i(668682),a=e.i(482671);let r=Object.freeze({gainDb:0}),n=(e,t,a)=>Math.min(a,Math.max(t,e));function i(e){let a=e??{},r="number"==typeof a.gainDb&&Number.isFinite(a.gainDb)?n(Math.round(100*a.gainDb)/100,-60,24):0,i="number"==typeof a.ceilingDb&&Number.isFinite(a.ceilingDb)?n(Math.round(10*a.ceilingDb)/10,-12,0):void 0,l=void 0===i?{gainDb:r}:{gainDb:r,ceilingDb:i},o=(0,t.cleanInserts)(a.inserts);o.length&&(l.inserts=o);let s=(0,t.cleanBuses)(a.buses);return s.length&&(l.buses=s),l}let l=new WeakMap;function o(e){let t=e?.main?.master;if(!t||"object"!=typeof t)return r;let a=l.get(t);if(a&&a.of.gainDb===t.gainDb&&a.of.ceilingDb===t.ceilingDb&&a.of.inserts===t.inserts&&a.of.buses===t.buses)return a.master;let n=i(t);return l.set(t,{of:{...t},master:n}),n}let s=(e,t)=>e===t||JSON.stringify(e??[])===JSON.stringify(t??[]),u=e=>0===e.gainDb&&void 0===e.ceilingDb&&!e.inserts?.length&&!e.buses?.length,c=e=>0===e.gainDb&&void 0===e.ceilingDb,f=(e,t)=>e.gainDb===t.gainDb&&e.ceilingDb===t.ceilingDb&&s(e.inserts,t.inserts)&&s(e.buses,t.buses);async function m({buffer:e,tracks:t,signal:r}){let n=()=>{if(r?.aborted){if(r.reason instanceof Error&&"AbortError"===r.reason.name)throw r.reason;throw new DOMException("Audio mix cancelled","AbortError")}};n();let i=o(t);if(c(i))return;let l=Array.from({length:e.numberOfChannels},(t,a)=>e.getChannelData(a));try{await (0,a.applyMasterInPlace)({channels:l,sampleRate:e.sampleRate,gainDb:i.gainDb,limiterCeilingDb:i.ceilingDb??null,signal:r})}catch(e){throw n(),e}n()}e.s(["MASTER_DB_MAX",0,24,"MASTER_DB_MIN",0,-60,"NO_MASTER",0,r,"TRUE_PEAK_CEILING_DB",0,-1,"applyMasterToBuffer",0,m,"isNoMaster",0,u,"isPlainMaster",0,c,"masterOf",0,o,"sameMaster",0,f,"withMaster",0,function(e,t){let a=o(e),r=i({...t,inserts:t.inserts??a.inserts,buses:t.buses??a.buses});if(f(r,a))return e;let{master:n,...l}=e.main;return{...e,main:u(r)?l:{...l,master:r}}}])},780863,e=>e.a(async(t,a)=>{try{var r=e.i(972640),n=e.i(668682),i=e.i(482671),l=t([r]);function o(e){let t=Math.max(0,Math.round(e)),a=new Float32Array(Math.max(1,t)),r=new Float32Array(Math.max(1,t)),n=0;return{length:t,process(e,i,l){if(0!==t)for(let o=0;o<l;o++){let l=a[n],s=r[n];a[n]=e[o],r[n]=i[o],e[o]=l,i[o]=s,++n===t&&(n=0)}}}}function s(e,t,a,n,i){if(1===n&&0===i)return;let l=(0,r.panMatrix)(i);for(let r=0;r<a;r++){let a=e[r],i=t[r];e[r]=(l.ll*a+l.lr*i)*n,t[r]=(l.rl*a+l.rr*i)*n}}function u(e,t,a,r,n,i=1){if(0!==i){if(1===i){for(let i=0;i<n;i++)e[i]+=a[i],t[i]+=r[i];return}for(let l=0;l<n;l++)e[l]+=a[l]*i,t[l]+=r[l]*i}}async function c({tracks:e,sources:t,output:a,sampleRate:r,windowSeconds:l=30,signal:f,kernel:m=(0,i.kernel)()}){let d=a[0].length,h=(0,n.resolveMix)(e),p=new Map;for(let e of t){let t=p.get(e.stripId);t?t.push(e):p.set(e.stripId,[e])}let v=function(e,t,a,r=(0,i.kernel)()){let l=new Map,o=new Set,s=0;for(let i of t){let t=e.strips.get(i),u=t&&t.chain.inserts.length?r.latency(t.chain,a):0;if(l.set(i,u),u>s&&(s=u),t)for(let e of(t.out!==n.MASTER_STRIP&&o.add(t.out),t.sends))o.add(e.bus)}let u=new Map,c=0;for(let t of e.buses){if(!o.has(t.id))continue;let e=t.chain.inserts.length?r.latency(t.chain,a):0;u.set(t.id,e),e>c&&(c=e)}let f=e.master.inserts.length?r.latency(e.master,a):0;return{strips:l,buses:u,tracksMax:s,busesMax:c,master:f,total:s+c+f}}(h,p.keys(),r,m),g=[],y=[];for(let[e,t]of p){let a=h.strips.get(e)??null;if(!a){y.push(...t);continue}let n=a.chain.inserts.length?m.makeChain(r,a.chain):null,i=n?n.latency():0;g.push({id:e,strip:a,sources:t,chain:n,align:o(v.tracksMax-i)})}y.length&&g.push({id:"",strip:null,sources:y,chain:null,align:o(v.tracksMax)});let b=Math.max(1,Math.round(l*r)),w=new Float32Array(b),x=new Float32Array(b),M=new Float32Array(b),k=new Float32Array(b),S=o(v.busesMax),P=h.buses.filter(e=>v.buses.has(e.id)).map(e=>{let t=e.chain.inserts.length?m.makeChain(r,e.chain):null;return{bus:e,chain:t,align:o(v.busesMax-(t?t.latency():0)),left:new Float32Array(b),right:new Float32Array(b)}}),E=new Map(P.map(e=>[e.bus.id,e])),_=h.master.inserts.length?m.makeChain(r,h.master):null,A=v.total,T=(0,i.pacer)(f),C=new Set;try{for(let e=0;e<d+A;e+=b){let t=Math.min(d+A,e+b),r=t-e,i=Math.min(t,d);for(let e of(M.fill(0,0,r),k.fill(0,0,r),P))e.left.fill(0,0,r),e.right.fill(0,0,r);for(let a of g){if(w.fill(0,0,r),x.fill(0,0,r),e<d)for(let t of a.sources)t.start>=i||t.end<=e||await t.mix(w,x,e,i);a.chain?.process(w,x,0,r),a.align.process(w,x,r);let l=a.strip;if(l){for(let e of l.sends){let t=e.pre?E.get(e.bus):void 0;t&&u(t.left,t.right,w,x,r,e.gain)}for(let e of(s(w,x,r,l.gain,l.pan),l.sends)){let t=e.pre?void 0:E.get(e.bus);t&&u(t.left,t.right,w,x,r,e.gain)}let e=l.out===n.MASTER_STRIP?null:E.get(l.out);e?u(e.left,e.right,w,x,r):u(M,k,w,x,r)}else u(M,k,w,x,r);for(let e of a.sources)e.end<=t&&!C.has(e)&&(C.add(e),e.release?.());await T()}for(let e of(S.process(M,k,r),P))e.chain?.process(e.left,e.right,0,r),e.align.process(e.left,e.right,r),s(e.left,e.right,r,e.bus.gain,e.bus.pan),u(M,k,e.left,e.right,r,+!e.bus.muted);_?.process(M,k,0,r);let[l,o]=a;for(let t=0;t<r;t++){let a=e+t-A;a<0||a>=d||(l[a]=M[t],o[a]=k[t])}await T()}}finally{for(let e of t)C.has(e)||e.release?.()}return{latency:A}}[r]=l.then?(await l)():l,e.s(["renderConsoleMix",0,c]),a()}catch(e){a(e)}},!1),83457,e=>{"use strict";class t{status;rendered;debounceMs;active;pending;ready;constructor(e,t,a=300){this.status=e,this.rendered=t,this.debounceMs=a,this.active=new Map,this.pending=new Map,this.ready=new Map}static MAX_READY_CACHE=48;render(e){let a=this.ready.get(e.key);if(a)return this.ready.delete(e.key),this.ready.set(e.key,a),Promise.resolve(a);let r=this.pending.get(e.key);if(r)return r;let n=Promise.resolve().then(e.render).then(a=>{let r={key:e.key,file:a};if(this.ready.set(e.key,r),this.ready.size>t.MAX_READY_CACHE){let e=new Set;for(let t of this.active.values())e.add(t.request.key),t.playing&&e.add(t.playing.key);for(let a of this.ready.keys()){if(this.ready.size<=t.MAX_READY_CACHE)break;e.has(a)||this.ready.delete(a)}}return this.pending.delete(e.key),this.settle(e.key,r),r},t=>{throw this.pending.delete(e.key),this.settle(e.key,null,t),t});return this.pending.set(e.key,n),n}isReady(e){return this.ready.has(e)}playing(e,t){let a=this.active.get(e);return void 0===t?a?.playing??null:this.ready.get(t)??(a?.request.key===t?a.playing:null)}sync(e){let t=new Set(e.map(e=>e.elementId));for(let[e,a]of this.active)t.has(e)||(clearTimeout(a.timer),this.active.delete(e),this.status(a.request,!1));for(let t of e){let e=this.active.get(t.elementId);if(e?.request.key===t.key)continue;clearTimeout(e?.timer);let a=this.ready.get(t.key),r=e?.request.source===t.source&&e.request.chain===t.chain?e.playing:null,n={request:t,playing:a??r};if(this.active.set(t.elementId,n),this.status(t,!a),a)continue;let i=()=>{n.timer=void 0,this.render(t).catch(()=>{})};e&&!this.pending.has(t.key)?n.timer=setTimeout(i,this.debounceMs):i()}}settle(e,t,a){let r=!1;for(let n of this.active.values())n.request.key===e&&(clearTimeout(n.timer),n.timer=void 0,t&&(n.playing=t,r=!0),this.status(n.request,!1,a));r&&this.rendered()}}e.s(["AudioFxPreview",0,t])},600383,e=>e.a(async(t,a)=>{try{e.s(["audioFxForPlayback",()=>U,"audioFxPlaybackKey",()=>ex,"collectAudibleCandidates",()=>J,"collectAudioClips",()=>es,"createAudioContext",()=>X,"createTimelineAudioBuffer",()=>eu,"decodeAudioToFloat32",()=>Z,"isAudioAbortError",()=>$,"prepareSpeech",()=>G,"subscribeFxRendered",()=>F,"syncAudioFxPreview",()=>W,"timelineExpectsExportAudio",()=>ee,"timelineHasAudio",()=>Q,"useAudioFxStatus",()=>ev]);var r=e.i(835059),n=e.i(496504),i=e.i(25661),l=e.i(929908),o=e.i(939738),s=e.i(799153),u=e.i(837270),c=e.i(520200),f=e.i(786419),m=e.i(335419),d=e.i(517940),h=e.i(903548);e.i(803840);var p=e.i(836310),v=e.i(109786),g=e.i(883500),y=e.i(233167),b=e.i(221836),w=e.i(220476),x=e.i(801909),M=e.i(44101),k=e.i(732750),S=e.i(848227),P=e.i(768834),E=e.i(972640),_=e.i(846696),A=e.i(327866),T=e.i(386817),C=e.i(86431),I=e.i(668682),D=e.i(780863),L=e.i(649906),R=e.i(83457),O=t([l,o,s,b,w,x,k,E,D]);[l,o,s,b,w,x,k,E,D]=O.then?(await O)():O;let ep=new Set;function F(e){return ep.add(e),()=>ep.delete(e)}let ev=(0,P.create)(()=>({applying:{},error:{}})),eg=new R.AudioFxPreview(({elementId:e,name:t},a,r)=>{let i=void 0===r?"":r instanceof Error?r.message:String(r);ev.setState(t=>{if(!!t.applying[e]===a&&(t.error[e]??"")===i)return t;let r={...t.applying},n={...t.error};return a?r[e]=!0:delete r[e],i?n[e]=i:delete n[e],{applying:r,error:n}}),i&&_.toast.error((0,n.t)("Audio effects on «{name}»: {message}",{name:t,message:i}))},()=>{for(let e of ep)e()}),ey=new WeakMap,eb=0;function N(e,t){let a;if(L.DEMO)return null;let r=(0,S.readFxChain)(e);if(0===r.length)return null;let n="audio"===e.type&&"library"===e.sourceType?`library:${e.sourceUrl}`:t?(a=ey.get(t.file),void 0===a&&(a=++eb,ey.set(t.file,a)),`media:${t.id}:${a}`):null;if(!n)return null;let i=(0,S.fxSettingsOf)(e),l=(0,S.fxSettingsKey)(i);return{key:`${n}|${r.join(",")}${l?`|${l}`:""}`,chain:r.join(","),settings:Object.keys(i).length?JSON.stringify(i):"",source:n}}function z(e){let t=Math.min(eM,e.numberOfChannels),a=e.length,r=new DataView(new ArrayBuffer(44+a*t*2)),n=(e,t)=>{for(let a=0;a<t.length;a++)r.setUint8(e+a,t.charCodeAt(a))};n(0,"RIFF"),r.setUint32(4,36+a*t*2,!0),n(8,"WAVE"),n(12,"fmt "),r.setUint32(16,16,!0),r.setUint16(20,1,!0),r.setUint16(22,t,!0),r.setUint32(24,e.sampleRate,!0),r.setUint32(28,e.sampleRate*t*2,!0),r.setUint16(32,2*t,!0),r.setUint16(34,16,!0),n(36,"data"),r.setUint32(40,a*t*2,!0);let i=Array.from({length:t},(t,a)=>e.getChannelData(a)),l=44;for(let e=0;e<a;e++)for(let t of i){let a=Math.max(-1,Math.min(1,t[e]));r.setInt16(l,a<0?32768*a:32767*a,!0),l+=2}return new Blob([r.buffer],{type:"audio/wav"})}async function q(e,t){let a=X({sampleRate:ek});try{let r=null;if("audio"===e.type&&"library"===e.sourceType){let t=await ei(e.sourceUrl,e.name);r=await a.decodeAudioData(await t.arrayBuffer())}else t&&(r=await er({asset:t,audioContext:a}));if(!r)throw Error("This clip has no readable audio.");return r}finally{a.close()}}let ew=new Map;function B(e,t){let a=N(e,t);return a?{...a,elementId:e.id,name:e.name,render:async()=>{let r=ew.get(a.source);r||(r=q(e,t).then(z),ew.set(a.source,r),r.catch(()=>ew.delete(a.source)));let i=new URLSearchParams({chain:a.chain});a.settings&&i.set("settings",a.settings);let l=await fetch(`/api/audio/fx?${i}`,{method:"POST",headers:{"Content-Type":"audio/wav","X-Studio":"1"},body:await r});if(!l.ok){let e=await l.json().catch(()=>null);throw Error(e?.error??(0,n.t)("Audio effects failed (HTTP {status}).",{status:l.status}))}return new File([await l.blob()],`${e.name} (effects).wav`,{type:"audio/wav"})}}:null}function H(e,t){let a=B(e,t);return a?eg.render(a).then(({file:e})=>e):null}function U(e,t){let a=N(e,t);return a?eg.playing(e.id,a.key):null}let ex=e=>eg.playing(e)?.key??"";function W(e,t){let a=[];if(e&&!L.DEMO){let r=new Map(t.map(e=>[e.id,e]));for(let t of[e.main,...e.overlay,...e.audio])for(let e of t.elements){if(!(0,s.canElementHaveAudio)(e))continue;let t=(0,s.hasMediaId)(e)?r.get(e.mediaId)??null:null;if(!(0,o.doesElementHaveEnabledAudio)({element:e,mediaAsset:t}))continue;let n=B(e,t);n&&a.push(n)}}eg.sync(a)}async function G({tracks:e,mediaAssets:t}){let a=[];for(let r of(0,x.collectVoiceElements)({tracks:e,mediaAssets:t})){let e=(0,x.voiceSourceOf)(r);e&&a.push((0,k.analyseSpeech)(e))}await Promise.all(a)}window.__gzAudioFx={render:async(e,t)=>{let a=await H(e,t);return a?new Uint8Array(await a.arrayBuffer()):null},key:(e,t)=>N(e,t)?.key??null,ready:(e,t)=>{let a=N(e,t);return!!a&&eg.isReady(a.key)},exportMix:async(e,t,a)=>{let r=await eu({tracks:e,mediaAssets:t,duration:a,normalize:!1});return r?new Uint8Array(await z(r).arrayBuffer()):null}};let eM=2,ek=48e3;class eS extends Error{clipId;clipName;assetId;interval;cause;constructor(e,t){const a=e.clipName?`\xab${e.clipName}\xbb (${e.clipId})`:e.clipId,r=e.assetId?` [asset ${e.assetId}]`:"",n=e.interval?` at ${e.interval.from.toFixed(2)}s–${e.interval.to.toFixed(2)}s`:"",i=e.cause instanceof Error?e.cause.message:"string"==typeof e.cause&&e.cause?e.cause:"";super(t??`Failed to decode audio for ${a}${r}${n}${i?`: ${i}`:""}`),this.name="AudioDecodeError",this.clipId=e.clipId,this.clipName=e.clipName,this.assetId=e.assetId,this.interval=e.interval,this.cause=e.cause}}function $(e){return(e instanceof DOMException||e instanceof Error)&&"AbortError"===e.name}function K(e){if(e?.aborted){if(e.reason instanceof Error){if("AbortError"===e.reason.name)throw e.reason;throw new DOMException(e.reason.message||"Audio mix cancelled","AbortError")}throw new DOMException("Audio mix cancelled","AbortError")}}function V(e){try{e.stop()}catch{}try{e.disconnect()}catch{}}async function Y({buffer:e,written:t,targetSampleRate:a,signal:r}){K(r);let n=new OfflineAudioContext(e.numberOfChannels,Math.max(1,Math.ceil(t*(a/e.sampleRate))),a),i=n.createBufferSource();i.buffer=e,i.connect(n.destination),i.start(0);let l=()=>V(i);r?.addEventListener("abort",l,{once:!0});try{let e=await n.startRendering();return K(r),e}finally{r?.removeEventListener("abort",l),V(i)}}async function j(e){"function"!=typeof e.close||"state"in e&&"closed"===e.state||await Promise.resolve(e.close()).catch(()=>{})}let eP=(e,t,a=!1)=>(0,x.makeClipEnvelope)({element:e,startTime:e.startTime/w.TICKS_PER_SECOND,duration:e.duration/w.TICKS_PER_SECOND,voiceRanges:t,trackMuted:a});function X({sampleRate:e}={}){return new(window.AudioContext||window.webkitAudioContext)(e?{sampleRate:e}:void 0)}async function Z({audioBlob:e,sampleRate:t}){let a,r=await e.arrayBuffer(),n=X({sampleRate:t});try{a=await n.decodeAudioData(r)}finally{await n.close().catch(()=>{})}let i=a.numberOfChannels,l=a.length,o=new Float32Array(l),s=Array.from({length:i},(e,t)=>a.getChannelData(t));for(let e=0;e<l;e++){let t=0;for(let a of s)t+=a[e];o[e]=t/i}return{samples:o,sampleRate:a.sampleRate}}function J({tracks:e,mediaAssets:t}){let a=[...e.overlay,e.main,...e.audio],r=new Map(t.map(e=>[e.id,e])),n=[],i=(0,C.silencedBySolo)(e);for(let e of a)if(!(0,C.isTrackSilent)(e,i))for(let t of e.elements){if(!(0,s.canElementHaveAudio)(t)||t.duration<=0)continue;let a=(0,s.hasMediaId)(t)?r.get(t.mediaId)??null:null;(0,o.doesElementHaveEnabledAudio)({element:t,mediaAsset:a})&&n.push({element:t,mediaAsset:a,trackId:e.id})}return n}function Q({tracks:e,mediaAssets:t}){return J({tracks:e,mediaAssets:t}).some(({element:e})=>!(0,l.isElementMuted)({element:e}))}async function ee({tracks:e,mediaAssets:t}){let a=new Set;for(let{element:r,mediaAsset:n}of J({tracks:e,mediaAssets:t}))if(!(0,l.isElementMuted)({element:r})){if("audio"===r.type||n?.hasAudio===!0)return!0;n&&a.add(n.file)}for(let e of a){let t=new m.Input({source:(0,p.fileSource)(e),formats:d.ALL_FORMATS});try{if(await t.getPrimaryAudioTrack())return!0}catch{return!0}finally{t.dispose()}}return!1}async function et({tracks:e,mediaAssets:t,audioContext:a,allowPartial:r=!1,signal:n,onWarning:i}){K(n);let o=J({tracks:e,mediaAssets:t});await G({tracks:e,mediaAssets:t}),K(n);let c=(0,x.collectVoiceRanges)({tracks:e,mediaAssets:t,speech:k.speechIfReady}),f=new Map(t.map(e=>[e.id,e])),m=[],d=new Map,h=Promise.resolve(),p=(e,t)=>{let a=d.get(e);if(!a){let r=()=>(K(n),t());a=h.then(r,r),d.set(e,a),h=a.catch(()=>{})}return a},v=e=>{let t=new eS(e);if(!r)throw t;return i?.({clipId:t.clipId,clipName:t.clipName,assetId:t.assetId,interval:t.interval,message:t.message}),null};for(let{element:e,mediaAsset:t,trackId:r}of o)if(K(n),!(0,l.isElementMuted)({element:e})){if("audio"===e.type){let t=e.startTime/w.TICKS_PER_SECOND,i=e.duration/w.TICKS_PER_SECOND,o="upload"===e.sourceType?e.mediaId:void 0,s="upload"===e.sourceType?`asset:${e.mediaId}`:`library:${e.sourceUrl}`;m.push(p(s,()=>ea({element:e,mediaMap:f,audioContext:a,strict:!0,signal:n})).then(a=>(K(n),a)?{timelineElement:e,buffer:a,startTime:t,duration:i,trimStart:e.trimStart/w.TICKS_PER_SECOND,trimEnd:e.trimEnd/w.TICKS_PER_SECOND,volume:(0,l.resolveEffectiveAudioGain)({element:e,trackMuted:!1,localTime:0}),muted:!1,retime:e.retime,envelope:eP(e,c),trackId:r}:v({clipId:e.id,clipName:e.name,assetId:o,interval:{from:t,to:t+i},cause:Error("Audio source decoded to an empty buffer")}),a=>{if($(a)||n?.aborted)throw a;return v({clipId:e.id,clipName:e.name,assetId:o,interval:{from:t,to:t+i},cause:a})}));continue}if("video"===e.type){if(!t||!(0,u.mediaSupportsAudio)({media:t}))continue;m.push(Promise.resolve({timelineElement:e,buffer:null,asset:t,startTime:e.startTime/w.TICKS_PER_SECOND,duration:e.duration/w.TICKS_PER_SECOND,trimStart:e.trimStart/w.TICKS_PER_SECOND,trimEnd:e.trimEnd/w.TICKS_PER_SECOND,volume:(0,l.resolveEffectiveAudioGain)({element:e,trackMuted:!1,localTime:0}),muted:!1,retime:e.retime,envelope:eP(e,c),trackId:r}))}}let g=await Promise.all(m);K(n);let y=[];for(let e of g)e&&y.push(e);let b=new Map;for(let e of y){K(n);let t=e.timelineElement,r=(0,s.hasMediaId)(t)?f.get(t.mediaId)??null:null,i=H(t,r);if(!i)continue;let l=await i;K(n);let o=b.get(l);o||(o=await a.decodeAudioData(await l.arrayBuffer()),K(n),b.set(l,o)),e.buffer=o}return y}async function ea({element:e,mediaMap:t,audioContext:a,strict:r=!1,signal:n}){try{if(K(n),"upload"===e.sourceType){let i=t.get(e.mediaId);if(!i){if(r)throw Error(`Missing media asset ${e.mediaId}`);return null}return await er({asset:i,audioContext:a,strict:r,signal:n})}if(e.buffer)return e.buffer;let i=await ei(e.sourceUrl,e.name);K(n);let l=await i.arrayBuffer();return K(n),await a.decodeAudioData(l.slice(0))}catch(e){if(r||$(e)||n?.aborted)throw e;return null}}async function er({asset:e,audioContext:t,strict:a=!1,signal:r}){if(K(r),"audio"===e.type)try{if((0,g.mayContainSparseAac)(e.file,e.name)){let a=await (0,g.readSparseAacAudioFile)(e.file,t,eM,r);if(a)return a.sampleRate===t.sampleRate?a:await Y({buffer:a,written:a.length,targetSampleRate:t.sampleRate,signal:r})}let a=await e.file.arrayBuffer();return K(r),await t.decodeAudioData(a.slice(0))}catch(e){if(a||$(e)||r?.aborted)throw e;return null}let n=new m.Input({source:(0,p.fileSource)(e.file),formats:d.ALL_FORMATS});try{K(r);let i=await n.getPrimaryAudioTrack();if(K(r),!i){if(a&&!0===e.hasAudio)throw Error("Expected audio track is missing from media file");return null}let l=new h.AudioBufferSink(i),o=t.sampleRate,s=await i.computeDuration();K(r);let u=await (0,v.trackBase)(l.buffers(0,.001));K(r);let c=await (0,g.gatherTrackAudio)(i,l,{context:t,base:u,from:0,to:s,maxChannels:eM,signal:r,wholeTrack:!0});if(K(r),!c)return null;let f=c.buffer;if(f.sampleRate===o)return f;return await Y({buffer:f,written:c.written,targetSampleRate:o,signal:r})}catch(e){if(a||$(e)||r?.aborted)throw e;return null}finally{n.dispose()}}async function*en(e,t){for await(let a of(K(t),e))K(t),yield a}let eE=new Map;function ei(e,t){let a=eE.get(e);return a||(a=fetch(e).then(async a=>{if(!a.ok)throw Error(`Library audio fetch failed: ${a.status}`);let r=a.headers.get("content-type")||"audio/mpeg";return A.useMissingLibrary.getState().markFound(e),new File([await a.blob()],t,{type:r})}).catch(async t=>{let a=await (0,A.libraryCopy)(e);if(a)return A.useMissingLibrary.getState().markFound(e),a;throw A.useMissingLibrary.getState().markMissing(e),t}),eE.set(e,a),a.catch(()=>eE.delete(e))),a}async function el({element:e,muted:t,volume:a}){try{let r=await ei(e.sourceUrl,e.name);return{timelineElement:e,id:e.id,sourceKey:`library:${e.sourceUrl}`,file:r,startTime:e.startTime/w.TICKS_PER_SECOND,duration:e.duration/w.TICKS_PER_SECOND,trimStart:e.trimStart/w.TICKS_PER_SECOND,trimEnd:e.trimEnd/w.TICKS_PER_SECOND,volume:a,muted:t,retime:e.retime}}catch(e){return null}}function eo({element:e,mediaAsset:t,muted:a,volume:r}){return{timelineElement:e,id:e.id,sourceKey:t.id,file:t.file,startTime:e.startTime/w.TICKS_PER_SECOND,duration:e.duration/w.TICKS_PER_SECOND,trimStart:e.trimStart/w.TICKS_PER_SECOND,trimEnd:e.trimEnd/w.TICKS_PER_SECOND,volume:r,muted:a,retime:e.retime}}async function es({tracks:e,mediaAssets:t}){let a=[...e.overlay,e.main,...e.audio],r=[],n=new Map(t.map(e=>[e.id,e])),i=[],c=(0,x.collectVoiceRanges)({tracks:e,mediaAssets:t,speech:k.speechIfReady}),f=(e,t)=>{if(!e)return e;e.envelope=eP(e.timelineElement,c,t);let a=e.timelineElement,r=U(a,(0,s.hasMediaId)(a)?n.get(a.mediaId)??null:null);return r&&(e.file=r.file,e.sourceKey=r.key),e},m=(0,C.silencedBySolo)(e);for(let e of a){let t=(0,C.isTrackSilent)(e,m);for(let a of e.elements){if(!(0,s.canElementHaveAudio)(a))continue;let e=(0,s.hasMediaId)(a)?n.get(a.mediaId)??null:null;if(!(0,o.doesElementHaveEnabledAudio)({element:a,mediaAsset:e}))continue;let c=t||(0,l.isElementMuted)({element:a}),m=(0,l.resolveEffectiveAudioGain)({element:a,trackMuted:t,localTime:0});if("audio"===a.type){if("upload"===a.sourceType){let e=n.get(a.mediaId);if(!e)continue;r.push(f(eo({element:a,mediaAsset:e,muted:c,volume:m}),t))}else i.push(el({element:a,muted:c,volume:m}).then(e=>f(e,t)));continue}"video"===a.type&&e&&(0,u.mediaSupportsAudio)({media:e})&&r.push(f(eo({element:a,mediaAsset:e,muted:c,volume:m}),t))}}for(let e of(await Promise.all(i)))e&&r.push(e);let d=new Map;for(let e of a)for(let t of e.elements)d.set(t.id,e.id);for(let e of r)e.trackId=d.get(e.id);return r}async function eu({tracks:e,mediaAssets:t,duration:a,sampleRate:n=ek,audioContext:l,normalize:o=!1,targetLufs:s,stage:u="master",allowPartial:b=!1,signal:x,onWarning:k,clipReader:S}){K(x);let P=l??X({sampleRate:n}),E=null;try{var _,A;let l,L,R,O,F,N,z=await et({tracks:e,mediaAssets:t,audioContext:P,allowPartial:b,signal:x,onWarning:k});if(K(x),0===z.length)return null;let q=a/w.TICKS_PER_SECOND,B=Math.ceil(q*n),H=P.createBuffer(2,B,n);E=S?S(P,x):(_=P,A=x,l=new Map,L=new WeakSet,R=!1,O=e=>{if(!L.has(e)){L.add(e);try{e.dispose()}catch{}}},F=()=>{if(!R){for(let e of(R=!0,A?.removeEventListener("abort",F),l.values()))e.then(e=>{e&&O(e.input)},()=>{});l.clear()}},A&&(A.aborted?R=!0:A.addEventListener("abort",F,{once:!0})),N=async e=>{K(A);let t=new m.Input({source:(0,p.fileSource)(e.file),formats:d.ALL_FORMATS});try{let a=await t.getPrimaryAudioTrack();if(R||A?.aborted)return O(t),K(A),null;if(!a){if(O(t),!0===e.hasAudio)throw Error("Expected audio track is missing from video file");return null}let r=new h.AudioBufferSink(a),n=await (0,v.trackBase)(en(r.buffers(0,.001),A));if(R||A?.aborted)return O(t),K(A),null;return{input:t,sink:r,audioTrack:a,base:n}}catch(e){throw O(t),e}},{read:async(e,t,a)=>{K(A);let r=l.get(e.id);r||(r=N(e),l.set(e.id,r),r.catch(()=>{l.get(e.id)===r&&l.delete(e.id)}));let n=await r;if(K(A),!n)return null;let i=await (0,g.gatherTrackAudio)(n.audioTrack,n.sink,{context:_,base:n.base,from:t,to:a,maxChannels:eM,signal:A});if(K(A),!i)return null;let{buffer:o,from:s,written:u}=i;return o.sampleRate===_.sampleRate?{buffer:o,from:s}:{buffer:await Y({buffer:o,written:u,targetSampleRate:_.sampleRate,signal:A}),from:s}},dispose:F});try{if((0,I.hasMixState)(e)){let t=function({audioElements:e,reader:t,context:a,outputLength:n,sampleRate:i,allowPartial:l=!1,signal:o,onWarning:s}){let u=[];for(let m of e){if(m.muted)continue;let e=(0,y.clipSampleSpan)(m,i),d=e.start,h=Math.min(n,e.start+e.length);if(h<=d)continue;let{duration:p,retime:v,trimStart:g}=m,b=(0,r.shouldMaintainPitch)({rate:v?.rate??1,maintainPitch:v?.maintainPitch}),w=null,x=null,M=()=>x??=(async()=>{K(o);let e=m.buffer,r=g;if(!e&&m.asset){let a=Math.max(0,g+(0,c.getSourceTimeAtClipTime)({clipTime:0,retime:v,duration:p})-e_),n=g+(0,c.getSourceTimeAtClipTime)({clipTime:p,retime:v,duration:p})+e_;try{let i=await t.read(m.asset,a,n);if(K(o),!i)return null;e=i.buffer,r=g-i.from}catch(e){return ec({error:e,element:m,asset:m.asset,interval:{from:m.startTime,to:m.startTime+p},allowPartial:l,signal:o,onWarning:s}),null}}if(!e)return null;if(!b)return{buffer:e,trimStart:r,retime:v};let n=await (0,f.renderRetimedBuffer)({audioContext:a,sourceBuffer:e,trimStart:r,clipDuration:p,retime:v,maintainPitch:!0});return K(o),{buffer:n,trimStart:0,retime:void 0}})();u.push({stripId:m.trackId?(0,C.ownTrackOf)(m.trackId):"",start:d,end:h,mix:async(a,r,u,f)=>{let d;K(o);let h=Math.max(0,u-e.start),x=Math.min(e.length,f-e.start);if(x<=h)return;w??=ed(m,i);let k={left:a,right:r,origin:u};if(m.buffer||b){let e=await M();if(K(o),!e)return;await eh({element:m,buffer:e.buffer,trimStart:e.trimStart,retime:e.retime,outputBuffer:null,outputLength:n,sampleRate:i,range:[h,x],shape:w,target:k,signal:o});return}if(!m.asset)return;let S=(0,y.clipTimeAtSample)(e,m.startTime,h,i),P=(0,y.clipTimeAtSample)(e,m.startTime,x,i),E=Math.max(0,g+(0,c.getSourceTimeAtClipTime)({clipTime:S,retime:v,duration:p})-e_),_=g+(0,c.getSourceTimeAtClipTime)({clipTime:P,retime:v,duration:p})+e_;try{d=await t.read(m.asset,E,_),K(o)}catch(e){ec({error:e,element:m,asset:m.asset,interval:{from:m.startTime+S,to:m.startTime+P},allowPartial:l,signal:o,onWarning:s});return}d&&await eh({element:m,buffer:d.buffer,trimStart:g-d.from,retime:v,outputBuffer:null,outputLength:n,sampleRate:i,range:[h,x],shape:w,target:k,signal:o})},release:()=>{w=null,x=null}})}return u}({audioElements:z,reader:E,context:P,outputLength:B,sampleRate:n,allowPartial:b,signal:x,onWarning:k});await (0,D.renderConsoleMix)({tracks:e,sources:t,output:[H.getChannelData(0),H.getChannelData(1)],sampleRate:n,signal:x})}else for(let e of z)K(x),!e.muted&&(e.buffer?await ef({element:e,buffer:e.buffer,trimStart:e.trimStart,context:P,outputBuffer:H,outputLength:B,sampleRate:n,signal:x}):e.asset&&await em({element:e,asset:e.asset,reader:E,context:P,outputBuffer:H,outputLength:B,sampleRate:n,allowPartial:b,signal:x,onWarning:k}))}finally{E.dispose(),E=null}if(K(x),"mix"===u)return H;if(await (0,T.applyMasterToBuffer)({buffer:H,tracks:e,signal:x}),K(x),o){let e=Array.from({length:2},(e,t)=>H.getChannelData(t));await (0,M.normalizeLoudness)({channels:e,sampleRate:n,signal:x,...s?{targetLufs:s}:{}}),K(x)}let U=await (0,i.applyAudioMasteringToBuffer)({audioBuffer:H,signal:x});return K(x),U}finally{E?.dispose(),l||await j(P)}}function ec({error:e,element:t,asset:a,interval:r,allowPartial:n,signal:i,onWarning:l}){if($(e)||i?.aborted)throw e;let o=e instanceof eS?e:new eS({clipId:t.timelineElement.id,clipName:t.timelineElement.name,assetId:a.id,interval:r,cause:e});if(!n)throw o;l?.({clipId:o.clipId,clipName:o.clipName,assetId:o.assetId,interval:o.interval,message:o.message})}async function ef({element:e,buffer:t,trimStart:a,context:n,outputBuffer:i,outputLength:l,sampleRate:o,signal:s}){K(s);let u=(0,r.shouldMaintainPitch)({rate:e.retime?.rate??1,maintainPitch:e.retime?.maintainPitch})?await (0,f.renderRetimedBuffer)({audioContext:n,sourceBuffer:t,trimStart:a,clipDuration:e.duration,retime:e.retime,maintainPitch:!0}):void 0;K(s),await eh({element:e,buffer:u??t,trimStart:u?0:a,retime:u?void 0:e.retime,outputBuffer:i,outputLength:l,sampleRate:o,signal:s})}let e_=.25;async function em({element:e,asset:t,reader:a,context:n,outputBuffer:i,outputLength:l,sampleRate:o,allowPartial:s=!1,signal:u,onWarning:f}){let{duration:m,retime:d,trimStart:h}=e,p=(e,r)=>a.read(t,Math.max(0,h+(0,c.getSourceTimeAtClipTime)({clipTime:e,retime:d,duration:m})-e_),h+(0,c.getSourceTimeAtClipTime)({clipTime:r,retime:d,duration:m})+e_);if((0,r.shouldMaintainPitch)({rate:d?.rate??1,maintainPitch:d?.maintainPitch})){let a;K(u);try{a=await p(0,m),K(u)}catch(a){ec({error:a,element:e,asset:t,interval:{from:e.startTime,to:e.startTime+m},allowPartial:s,signal:u,onWarning:f});return}a&&await ef({element:e,buffer:a.buffer,trimStart:h-a.from,context:n,outputBuffer:i,outputLength:l,sampleRate:o,signal:u});return}let v=ed(e,o),g=(0,y.clipSampleSpan)(e,o).length;for(let a=0;a<m;a+=60){let r;K(u);let n=a+60,c=Math.min(n,m);try{r=await p(a,c),K(u)}catch(r){ec({error:r,element:e,asset:t,interval:{from:e.startTime+a,to:e.startTime+c},allowPartial:s,signal:u,onWarning:f});continue}r&&await eh({element:e,buffer:r.buffer,trimStart:h-r.from,retime:d,outputBuffer:i,outputLength:l,sampleRate:o,range:[Math.floor(a*o),n>=m?g:Math.floor(n*o)],shape:v,signal:u})}}function ed(e,t){let a=(0,y.clipSampleSpan)(e,t).length;return{gains:(0,x.isEnvelopeDynamic)(e.envelope)?(0,x.renderEnvelopeGains)(e.envelope,a,t):null,pans:(0,E.isPanned)(e.timelineElement)?(0,E.renderPanValues)(e.timelineElement,a,t):null}}async function eh({element:e,buffer:t,trimStart:a,retime:r,outputBuffer:n,outputLength:i,sampleRate:l,range:o,shape:s,target:u,signal:f}){K(f);let{startTime:m,duration:d}=e,h=(0,y.clipSampleSpan)(e,l),p=h.start,[g,b]=o??[0,h.length],{gains:w,pans:x}=s??ed(e,l),M=u?u.origin:0,k=u?Math.min(i,M+u.left.length):i,S=e=>u?0===e?u.left:u.right:n.getChannelData(e),P=!1,_=performance.now(),A=async()=>{K(f),(!P||performance.now()-_>=8)&&(await new Promise(e=>setTimeout(e,0)),P=!0,_=performance.now()),K(f)},T=(0,v.stereoSources)(t,0),C=(0,v.stereoSources)(t,1),I=S(0),D=S(1),L=t.length,R=(e,t,a,r)=>{let n=0;for(let[i,l]of e)n+=l*(i[t]*(1-r)+i[a]*r);return n},O=(0,E.isPanned)(e.timelineElement)?x?{...E.CENTRE}:(0,E.panMatrix)((0,E.readPan)(e.timelineElement)):null,F=g+65536;for(let n=g;n<b;n++){n===F&&(await A(),F+=65536);let i=p+n;if(i>=k)break;let o=(0,y.clipTimeAtSample)(h,m,n,l),s=a+(0,c.getSourceTimeAtClipTime)({clipTime:o,retime:r,duration:d}),u=Math.max(0,s*t.sampleRate);if(u>=L)break;let f=Math.floor(u),v=Math.min(L-1,f+1),g=u-f,b=R(T,f,v,g),S=R(C,f,v,g),P=w?w[n]:e.volume;O?(x&&(0,E.writePanMatrix)(x[n],O),I[i-M]+=(O.ll*b+O.lr*S)*P,D[i-M]+=(O.rl*b+O.rr*S)*P):(I[i-M]+=b*P,D[i-M]+=S*P)}}a()}catch(e){a(e)}},!1),478401,e=>{"use strict";var t=e.i(274819);let a="waveform-summaries",r={read:0,missed:0,written:0,failed:0};async function n(e){try{if("u"<typeof navigator||!navigator.storage?.getDirectory)return null;let t=await navigator.storage.getDirectory();return await t.getDirectoryHandle(a,{create:e})}catch{return null}}function i(e){let t=e.replace(/[^a-zA-Z0-9_-]/g,"_");if(t.length<=80)return t;let a=0x811c9dc5,r=0x1000193;for(let t=0;t<e.length;t++)a=Math.imul(a^e.charCodeAt(t),0x1000193),r=Math.imul(r^e.charCodeAt(e.length-1-t),0x811c9dc5);return`${t.slice(0,40)}_${(a>>>0).toString(16)}${(r>>>0).toString(16)}`}function l({sourceKey:e,file:t}){return`${i(e)}.${t.size}.${Math.round(t.lastModified??0)}.v1.f32`}async function o({sourceKey:e,file:t,bucketSize:a}){try{let i,o=await n(!1);if(!o)return null;let s=l({sourceKey:e,file:t});try{i=await o.getFileHandle(s)}catch{return r.missed++,null}let u=function({bytes:e,bucketSize:t}){if(e.byteLength<32)return null;let a=new DataView(e);if(0x46575a47!==a.getUint32(0,!0)||1!==a.getUint32(4,!0))return null;let r=a.getFloat64(8,!0),n=a.getFloat64(16,!0),i=a.getUint32(28,!0);return a.getUint32(24,!0)===t&&0!==i&&e.byteLength===32+4*i&&r>0&&n>0&&Math.ceil(n/t)===i?{sampleRate:r,totalSamples:n,bucketSize:t,amplitudes:new Float32Array(e,32,i)}:null}({bytes:await (await i.getFile()).arrayBuffer(),bucketSize:a});if(!u)return await o.removeEntry(s).catch(()=>{}),r.missed++,null;return r.read++,u}catch{return r.failed++,null}}async function s({sourceKey:e,file:i,summary:o}){try{let s,f,m=await n(!0);if(!m)return;await u({sourceKey:e});let d=l({sourceKey:e,file:i}),h=await m.getFileHandle(d,{create:!0}),{header:p,peaks:v}=(s=new ArrayBuffer(32),(f=new DataView(s)).setUint32(0,0x46575a47,!0),f.setUint32(4,1,!0),f.setFloat64(8,o.sampleRate,!0),f.setFloat64(16,o.totalSamples,!0),f.setUint32(24,o.bucketSize,!0),f.setUint32(28,o.amplitudes.length,!0),{header:s,peaks:o.amplitudes});await (0,t.writeOpfsFile)({handle:h,path:[a],name:d,parts:[p,v]}),r.written++,await c(m)}catch{r.failed++}}async function u({sourceKey:e}){try{let t=await n(!1);if(!t)return;let a=`${i(e)}.`,r=[];for await(let e of t.keys())e.startsWith(a)&&r.push(e);for(let e of r)await t.removeEntry(e).catch(()=>{})}catch{}}async function c(e){let t=[];for await(let[a,r]of e.entries()){if("file"!==r.kind)continue;let e=await r.getFile();t.push({name:a,size:e.size,date:e.lastModified})}let a=t.reduce((e,t)=>e+t.size,0);for(let r of(t.sort((e,t)=>e.date-t.date),t)){if(a<=0x10000000)break;await e.removeEntry(r.name).catch(()=>{}),a-=r.size}}e.s(["readStoredSummary",0,o,"removeStoredSummaries",0,u,"waveformStoreStats",0,r,"writeStoredSummary",0,s])},153963,e=>{"use strict";e.s(["LruBytes",0,class{onEvict;map;bytes;constructor(e){this.onEvict=e,this.map=new Map,this.bytes=0}get size(){return this.map.size}has(e){return this.map.has(e)}peek(e){return this.map.get(e)?.value}get(e){let t=this.map.get(e);if(t)return this.map.delete(e),this.map.set(e,t),t.value}set(e,t,a){let r=this.map.get(e);r&&(this.bytes-=r.bytes,this.map.delete(e)),this.map.set(e,{value:t,bytes:a}),this.bytes+=a}resize(e,t){let a=this.map.get(e);a&&(this.bytes+=t-a.bytes,a.bytes=t)}delete(e){let t=this.map.get(e);return!!t&&(this.map.delete(e),this.bytes-=t.bytes,!0)}clear(){this.map.clear(),this.bytes=0}keys(){return this.map.keys()}shrinkTo(e,t){let a=0;for(let[r,n]of[...this.map]){if(this.bytes<=e)break;t?.(r,n.value)||(this.map.delete(r),this.bytes-=n.bytes,a++,this.onEvict?.(r,n.value))}return a}}])},556155,e=>{e.q(((typeof document!=="undefined"||/^blob:/.test(self.location.href)?"./":(function(h){var i=h.indexOf("/_next/");return i>=0?h.slice(0,i+1):new URL("./",h).href})(self.location.href))+"_next/static/media/summary.worker.0jrw3sz32eqv4.js"))},692119,e=>{e.v(function(t,a){return e.b(t,"static/chunks/turbopack-worker-0sjn--fhq~1cg.js",["static/chunks/0o7pfcyhrpn8..js","static/chunks/00.dqafnuej2z.js","static/chunks/turbopack-0i2prf56g3zoy.js"],a)})},437560,e=>e.a(async(t,a)=>{try{e.s(["waveformCache",()=>g]);var r=e.i(600383),n=e.i(956134),i=e.i(421733),l=e.i(478401),o=e.i(153963),s=e.i(415304),u=t([r]);[r]=u.then?(await u)():u;class m{summaries=new o.LruBytes;budget={name:"waveforms",used:()=>this.summaries.bytes,shrink:e=>void this.summaries.shrinkTo(e)};getSourceSummary({sourceKey:e,audioBuffer:t,sourceFile:a,audioUrl:r}){let n=this.summaries.get(e);if(n)return n;let i=this.buildSummary({sourceKey:e,audioBuffer:t,sourceFile:a,audioUrl:r}).catch(t=>{throw this.summaries.delete(e),t});return this.summaries.set(e,i,0),i.then(t=>{this.summaries.get(e)===i&&(this.summaries.resize(e,t.amplitudes.byteLength),(0,s.noteUse)(this.budget))},()=>{}),i}clearSource({sourceKey:e}){this.summaries.delete(e),(0,l.removeStoredSummaries)({sourceKey:e})}clearAll(){this.summaries.clear()}async buildSummary({sourceKey:e,audioBuffer:t,sourceFile:a,audioUrl:i}){if(t)return(0,n.buildSourceWaveformSummary)({sourceKey:e,buffer:t});if(a)try{return await c({sourceKey:e,file:a})}catch(e){if(a.type.startsWith("video/"))throw e}let l=null;if(a)l=await a.arrayBuffer();else if(i){let e=await fetch(i);if(!e.ok)throw Error(`Failed to fetch waveform source: ${e.status}`);l=await e.arrayBuffer()}if(!l)throw Error(`No waveform source available for ${e}`);let o=(0,r.createAudioContext)();try{let t=await o.decodeAudioData(l);return(0,n.buildSourceWaveformSummary)({sourceKey:e,buffer:t})}finally{o.close()}}}let d=null,h=!1,p=0,v=new Map;async function c({sourceKey:t,file:a}){let r=!(0,i.speedOff)("waveStore");if(r){let e=await (0,l.readStoredSummary)({sourceKey:t,file:a,bucketSize:128});if(e)return{sourceKey:t,...e}}let n=await function(t){if(h||(0,i.speedOff)("waveWorker")||"u"<typeof Worker)return Promise.resolve(null);if(!d){try{d=e.r(692119)(Worker,{type:"module"})}catch{return h=!0,Promise.resolve(null)}d.onmessage=e=>{let t=v.get(e.data.id);v.delete(e.data.id),t?.(e.data)},d.onerror=()=>{for(let e of(h=!0,d=null,v.values()))e(null);v.clear()}}let a=++p,r=d;return new Promise(e=>{v.set(a,e),r.postMessage({id:a,file:t,bucketSize:128})})}(a),o=n?.ok?{sourceKey:t,sampleRate:n.sampleRate,totalSamples:n.totalSamples,bucketSize:128,amplitudes:n.amplitudes}:await f({sourceKey:t,file:a});return r&&(0,l.writeStoredSummary)({sourceKey:t,file:a,summary:o}),o}async function f({sourceKey:t,file:a}){let{ALL_FORMATS:r,AudioBufferSink:n,Input:i}=await e.A(78784),{fileSource:l}=await e.A(59903),o=new i({source:l(a),formats:r});try{let e=await o.getPrimaryAudioTrack();if(!e)throw Error(`No audio track in ${t}`);let a=new n(e),r=[],i=0,l=0,s=0,u=0;for await(let{buffer:e}of a.buffers(0)){i||=e.sampleRate;let t=Array.from({length:e.numberOfChannels},(t,a)=>e.getChannelData(a));for(let a=0;a<e.length;a++){for(let e of t){let t=e[a]<0?-e[a]:e[a];t>s&&(s=t)}128==++u&&(r.push(s),s=0,u=0)}l+=e.length}if(u>0&&r.push(s),!i||0===r.length)throw Error(`Empty audio in ${t}`);return{sourceKey:t,sampleRate:i,totalSamples:l,bucketSize:128,amplitudes:Float32Array.from(r)}}finally{o.dispose()}}"u">typeof globalThis&&(globalThis.__gzWaveStore=l.waveformStoreStats);let g=new m;(0,s.joinBudget)(g.budget),a()}catch(e){a(e)}},!1)]);