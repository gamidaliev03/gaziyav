(globalThis.TURBOPACK||(globalThis.TURBOPACK=[])).push(["object"==typeof document?document.currentScript:void 0,896714,e=>{"use strict";function t(...e){return e}let r=t("video","image","graphic"),a=t("video","audio"),n=t("video","image","text","sticker","graphic");e.s(["MASKABLE_ELEMENT_TYPES",0,r,"RETIMABLE_ELEMENT_TYPES",0,a,"VISUAL_ELEMENT_TYPES",0,n])},567157,e=>e.a(async(t,r)=>{try{var a=e.i(205087),n=t([a]);[a]=n.then?(await n)():n;let i={"pro.fx.handheld":"studio.handheld","pro.fx.pushIn":"studio.kenBurns","pro.fx.tiltShift":"kadr.effect.tiltShift","pro.fx.neonEdges":"kadr.effect.neon","pro.fx.filmGrain":"studio.grain","pro.fx.oldFilm":"kadr.effect.oldFilm","pro.fx.halftone":"kadr.effect.halftone","pro.fx.posterize":"kadr.effect.posterize","pro.fx.thermal":"kadr.effect.thermal","pro.fx.nightVision":"kadr.effect.nightVision","pro.fx.comic":"kadr.effect.comic","kadr.effect.chromatic":"studio.rgbSplit","kadr.effect.strobe":"studio.flash","pro.fx.leakWarm":"studio.lightLeak","pro.fx.leakPink":"studio.lightLeak","pro.fx.leakBlue":"studio.lightLeak","pro.fx.flashIn":"studio.flash","pro.fx.strobe":"studio.flash","pro.fx.colorFlash":"studio.flash","pro.fx.duotonePink":"kadr.effect.duotone","pro.fx.duotoneTeal":"kadr.effect.duotone","pro.fx.neonEdgesCyan":"kadr.effect.neon","pro.fx.mirrorH":"kadr.effect.mirror","pro.fx.mirrorV":"kadr.effect.mirror","pro.fx.kaleido6":"kadr.effect.kaleidoscope","pro.fx.kaleido8":"kadr.effect.kaleidoscope","pro.fx.letterbox239":"kadr.effect.letterbox","pro.fx.letterbox185":"kadr.effect.letterbox","pro.fx.vignetteSoft":"studio.vignette","pro.fx.chromaticAberration":"studio.rgbSplit","pro.fx.radialBlur":"studio.zoomBlur","pro.fx.earthquake":"studio.shake","pro.fx.vibrate":"studio.shake","pro.fx.impact":"studio.shake","pro.fx.motionBlurV":"pro.fx.motionBlur","pro.fx.tiles2":"pro.fx.tiles","pro.fx.tiles3":"pro.fx.tiles"};class l extends a.DefinitionRegistry{constructor(){super("effect")}has(e){return super.has(e)||e in i&&super.has(i[e])}get(e){return!super.has(e)&&e in i?super.get(i[e]):super.get(e)}}let o=new l;e.s(["effectsRegistry",0,o]),r()}catch(e){r(e)}},!1),963144,e=>{"use strict";let t=new Set,r=0;function a(){let e=0;for(let r of t)try{r(),e++}catch{}return r++,e}let n=new Set;function i(e){for(let t of n)try{t(e)}catch{}("warning"===e||"critical"===e)&&a()}{let e=window.studioApp;e?.onMemoryPressure?.(i);let n=window;n.__studioMemory={...n.__studioMemory??{},relieve:a,signal:i,caches:()=>t.size,relieved:()=>r}}e.s(["onMemoryPressure",0,function(e){return t.add(e),()=>t.delete(e)},"onPressureLevel",0,function(e){return n.add(e),()=>n.delete(e)}])},724978,e=>{"use strict";var t=e.i(68207);let r=e=>e<0?0:e>1?1:e,a=(e,t,r)=>e+(t-e)*r;function n([e,t,r]){let a=Math.max(e,t,r),i=a-Math.min(e,t,r),l=0;return i>1e-6&&(l=(a===e?(t-r)/i%6:a===t?(r-e)/i+2:(e-t)/i+4)*60)<0&&(l+=360),[l,a<=0?0:i/a,a]}let i=(e,t,r)=>{let a,n=((a=Math.abs(e-t)%360)>180?360-a:a)/Math.max(r,1);return n>=1?0:.5+.5*Math.cos(Math.PI*n)};function l(e,t,r){if(0===t)return e;let n=1+6*Math.abs(t),i=1/(1+Math.exp(-n*(0-r))),l=1/(1+Math.exp(-n*(1-r))),o=(1/(1+Math.exp(-n*(e-r)))-i)/(l-i);return t>0?a(e,o,t):a(e,r+(e-r)*(1+.6*t),1)}function o(e,t){if(e<=t)return e;let r=1-t,a=(e-t)/r,n=(1.3-t)/r;return a>=n?1:t+r*(1-Math.exp(-1.4*a))/(1-Math.exp(-1.4*n))}function s(e,t,a,n){let i=n.pivot??.45,s=n.contrast??0,u=l(r(e),s,i)+Math.max(0,e-1),c=l(r(t),s,i)+Math.max(0,t-1),f=l(r(a),s,i)+Math.max(0,a-1),m=n.crush??0;m>0&&(u=Math.max(0,(u-m)/(1-m)),c=Math.max(0,(c-m)/(1-m)),f=Math.max(0,(f-m)/(1-m)));let d=n.fade??0;d>0&&(u=d+u*(1-.6*d),c=d+c*(1-.6*d),f=d+f*(1-.6*d));let h=n.knee??.78,p=.2126*u+.7152*c+.0722*f;if(p>1e-4){let e=o(p,h)/p;u*=e,c*=e,f*=e}let v=Math.max(u,c,f);if(v>1){let e=.2126*u+.7152*c+.0722*f,t=e>=1?1:(v-1)/(v-e);u+=(e-u)*t,c+=(e-c)*t,f+=(e-f)*t}let g=h+(1-h)*.5;return[o(u,g),o(c,g),o(f,g)]}let u=[{id:"g.blockbuster",name:"Blockbuster",category:"Movies",theme:"action",contrast:.45,temp:.1,sat:1.05,shadows:[-.05,.03,.08],highs:[.07,.02,-.06],skin:.75},{id:"g.tealOrangePro",name:"Teal & Orange Pro",category:"Movies",theme:"city",contrast:.35,sat:1.1,hue:[[200,60,-10],[35,30,-5]],shadows:[-.06,.04,.09],highs:[.09,.03,-.07],skin:.8},{id:"g.noir",name:"Noir",category:"Movies",theme:"city-night",mono:[.35,.55,.1],contrast:.7,crush:.05,knee:.85},{id:"g.fincher",name:"Green Thriller",category:"Movies",theme:"city",contrast:.3,sat:.75,temp:-.1,tint:-.35,shadows:[-.02,.05,.02],highs:[.04,.05,-.03],fade:.03},{id:"g.pastelFrame",name:"Pastel Symmetry",category:"Movies",theme:"travel",contrast:-.2,fade:.08,sat:.9,temp:.15,mids:[.04,0,.03],hue:[[120,50,-15]],satAt:[[30,40,1.15],[200,50,.8]]},{id:"g.neonSciFi",name:"Neon Sci-Fi",category:"Movies",theme:"city-night",contrast:.4,sat:1.25,temp:-.3,tint:.3,shadows:[.02,-.02,.1],highs:[.08,-.02,.06],hue:[[30,40,-20]]},{id:"g.bleachBypass",name:"Bleach Bypass",category:"Movies",theme:"action",bleach:.8,contrast:.25,sat:.85},{id:"g.dayForNight",name:"Day for Night",category:"Movies",theme:"nature",night:.9,contrast:.2,crush:.02},{id:"g.desertEpic",name:"Desert Epic",category:"Movies",theme:"travel",contrast:.35,temp:.45,sat:.95,highs:[.06,.03,-.05],shadows:[.02,0,-.02],hue:[[200,50,15]]},{id:"g.matrix",name:"Code Green",category:"Movies",theme:"tech",contrast:.4,sat:.7,tint:-.7,shadows:[-.03,.04,-.01],highs:[-.02,.06,0],skin:.4},{id:"g.westernDust",name:"Western Dust",category:"Movies",theme:"travel",contrast:.3,temp:.55,sat:.7,fade:.05,highs:[.07,.03,-.04]},{id:"g.coldWar",name:"Cold Steel",category:"Movies",theme:"city",contrast:.35,temp:-.45,sat:.6,shadows:[-.03,0,.05],skin:.7},{id:"g.romance",name:"Romance",category:"Movies",theme:"wedding",contrast:.1,temp:.25,tint:.15,sat:.95,fade:.04,highs:[.05,.02,.01]},{id:"g.horror",name:"Dread",category:"Movies",theme:"city-night",contrast:.5,sat:.5,temp:-.2,tint:-.2,crush:.04,shadows:[-.02,.02,.03]},{id:"g.superhero",name:"Hero",category:"Movies",theme:"sports",contrast:.5,sat:1.25,vib:.3,highs:[.04,.02,-.03],skin:.8},{id:"g.indie",name:"Indie",category:"Movies",theme:"portrait",contrast:-.1,fade:.06,sat:.85,temp:.1,mids:[.02,.01,-.01]},{id:"g.landscapeCool",name:"Cool Landscape 100",category:"Film",theme:"nature",contrast:.3,temp:-.15,sat:1.1,satAt:[[120,50,1.15],[210,50,1.2]],hue:[[90,40,10]]},{id:"g.slide64",name:"Slide 64",category:"Film",theme:"travel",contrast:.45,sat:1.25,crush:.03,satAt:[[0,30,1.2],[210,50,1.15]],highs:[.02,.01,-.02]},{id:"g.tungsten800",name:"Tungsten 800 Night",category:"Film",theme:"city-night",contrast:.3,temp:-.35,sat:1.1,highs:[.1,0,-.04],shadows:[-.02,.02,.06],hue:[[0,30,8]]},{id:"g.crossProcess",name:"Cross Process",category:"Film",theme:"fashion",cross:.85,sat:1.1},{id:"g.expired",name:"Expired Film",category:"Film",theme:"travel",contrast:-.1,fade:.1,temp:.2,tint:.2,sat:.8,shadows:[.03,0,.05],highs:[.05,.04,-.04]},{id:"g.instant",name:"Instant Print",category:"Film",theme:"kids",contrast:-.15,fade:.09,temp:.15,sat:.85,mids:[.02,.03,0],highs:[.04,.04,0]},{id:"g.superEight",name:"Super 8",category:"Film",theme:"travel",contrast:.2,temp:.35,sat:.9,fade:.07,highs:[.06,.03,-.03],knee:.7},{id:"g.cineNeg",name:"Cine Negative",category:"Film",theme:"portrait",contrast:-.05,fade:.05,sat:.9,shadows:[-.02,.02,.04],highs:[.04,.02,-.01],skin:.85},{id:"g.goldenStock",name:"Gold 200",category:"Film",theme:"travel",contrast:.25,temp:.4,sat:1.05,highs:[.07,.04,-.03],satAt:[[50,30,1.2]]},{id:"g.chrome",name:"Chrome",category:"Film",theme:"cars",contrast:.4,sat:.9,temp:-.1,highs:[.02,.02,.04],satAt:[[0,40,1.15],[210,40,1.15]]},{id:"g.seventies",name:"70s",category:"Retro",theme:"music",contrast:.05,fade:.08,temp:.4,sat:.85,tint:.1,shadows:[.04,.02,-.02],highs:[.06,.04,-.05],hue:[[120,60,-20]]},{id:"g.eighties",name:"80s",category:"Retro",theme:"music",contrast:.3,sat:1.2,tint:.3,shadows:[.03,-.02,.08],highs:[.07,0,.05]},{id:"g.camcorder",name:"90s Camcorder",category:"Retro",theme:"kids",contrast:.15,sat:1.1,temp:-.05,tint:-.1,fade:.05,knee:.68,mids:[0,.02,.02]},{id:"g.y2k",name:"Y2K",category:"Retro",theme:"fashion",contrast:.2,sat:1.15,temp:-.2,tint:.25,highs:[.03,.03,.08],fade:.03},{id:"g.sixties",name:"60s Print",category:"Retro",theme:"fashion",contrast:.1,fade:.07,sat:.95,temp:.2,shadows:[0,.03,.04],satAt:[[0,30,1.2]]},{id:"g.vhsColor",name:"VHS Colour",category:"Retro",theme:"kids",contrast:.1,sat:1.2,fade:.06,knee:.66,tint:.15,shadows:[0,0,.05]},{id:"g.oldPhoto",name:"Old Photo",category:"Retro",theme:"portrait",mono:[.3,.59,.11],contrast:.1,fade:.1,shadows:[.06,.02,-.03],highs:[.1,.06,-.02]},{id:"g.technicolor",name:"Three-Strip",category:"Retro",theme:"fashion",contrast:.3,sat:1.35,satAt:[[0,30,1.25],[120,40,1.2],[220,40,1.2]]},{id:"g.moody",name:"Moody",category:"Mood",theme:"nature",contrast:.35,exposure:-.25,sat:.75,temp:-.1,crush:.02,shadows:[-.02,.01,.03],highs:[.03,.02,0],skin:.7},{id:"g.darkForest",name:"Dark Forest",category:"Mood",theme:"nature",contrast:.3,exposure:-.3,sat:.8,hue:[[100,50,25]],satAt:[[100,60,.7]],shadows:[-.02,.03,.02]},{id:"g.brightAiry",name:"Bright & Airy",category:"Life",theme:"wedding",exposure:.3,contrast:-.2,fade:.04,sat:.9,temp:.08,highs:[.02,.02,.02],knee:.72,skin:.9},{id:"g.dreamy",name:"Dreamy",category:"Mood",theme:"wedding",exposure:.15,contrast:-.25,fade:.08,sat:.85,tint:.15,highs:[.05,.03,.04]},{id:"g.melancholy",name:"Melancholy",category:"Mood",theme:"city",contrast:.1,sat:.55,temp:-.25,fade:.05,shadows:[-.01,.01,.04]},{id:"g.warmGlow",name:"Warm Glow",category:"Mood",theme:"portrait",contrast:.1,temp:.4,sat:1,highs:[.06,.03,-.02],knee:.7,skin:.85},{id:"g.coldMorning",name:"Cold Morning",category:"Mood",theme:"nature",contrast:.15,temp:-.4,sat:.85,fade:.04,highs:[0,.02,.05]},{id:"g.goldenHour",name:"Golden Hour",category:"Mood",theme:"nature",contrast:.2,temp:.55,sat:1.1,highs:[.08,.04,-.03],shadows:[.02,0,-.02],skin:.8},{id:"g.blueHour",name:"Blue Hour",category:"Mood",theme:"city-night",contrast:.25,temp:-.5,sat:1.05,shadows:[-.02,0,.06],highs:[.04,.02,0]},{id:"g.stormy",name:"Stormy",category:"Mood",theme:"nature",contrast:.45,exposure:-.2,sat:.6,temp:-.2,crush:.03},{id:"g.faded",name:"Faded",category:"Mood",theme:"fashion",contrast:-.15,fade:.12,sat:.8},{id:"g.muted",name:"Muted",category:"Mood",theme:"business",contrast:.05,sat:.65,fade:.04},{id:"g.lavender",name:"Lavender",category:"Mood",theme:"beauty",contrast:-.05,tint:.35,temp:-.05,fade:.05,sat:.9,highs:[.03,0,.05]},{id:"g.mint",name:"Mint",category:"Mood",theme:"beauty",contrast:-.05,tint:-.3,temp:-.1,fade:.05,sat:.9,highs:[0,.04,.03]},{id:"g.peach",name:"Peach",category:"Mood",theme:"beauty",contrast:-.1,temp:.25,tint:.15,fade:.05,sat:.95,highs:[.05,.03,.01]},{id:"g.cyberpunk",name:"Cyberpunk",category:"Mood",theme:"gaming",contrast:.45,sat:1.35,tint:.45,temp:-.25,shadows:[.03,-.03,.1],highs:[.1,-.02,.04],hue:[[60,40,-30]]},{id:"g.vaporwave",name:"Vaporwave",category:"Mood",theme:"music",contrast:.1,fade:.05,sat:1.2,tint:.5,temp:-.15,shadows:[.02,-.02,.08],highs:[.06,0,.06]},{id:"g.underwater",name:"Underwater",category:"Mood",theme:"travel",contrast:.1,temp:-.6,tint:-.2,sat:.95,shadows:[-.04,.03,.06]},{id:"g.weddingSoft",name:"Wedding Soft",category:"Life",theme:"wedding",exposure:.2,contrast:-.15,fade:.05,temp:.12,sat:.92,knee:.7,skin:.95},{id:"g.weddingFilm",name:"Wedding Film",category:"Life",theme:"wedding",contrast:.05,fade:.06,temp:.18,sat:.9,highs:[.04,.03,0],satAt:[[120,50,.8]],skin:.9},{id:"g.lifestyle",name:"Lifestyle",category:"Life",theme:"fashion",exposure:.1,contrast:.1,sat:1.05,vib:.2,temp:.08,skin:.85},{id:"g.cleanSkin",name:"Clean Skin",category:"Life",theme:"beauty",exposure:.1,contrast:.05,sat:1,satAt:[[25,25,.85]],skin:1},{id:"g.vlog",name:"Vlog",category:"Life",theme:"travel",contrast:.2,sat:1.12,vib:.25,temp:.05},{id:"g.minimal",name:"Minimal",category:"Life",theme:"business",exposure:.15,contrast:0,sat:.8,fade:.03},{id:"g.office",name:"Office",category:"Life",theme:"business",contrast:.15,temp:-.1,sat:.9,highs:[0,.01,.03]},{id:"g.realEstate",name:"Bright Interior",category:"Life",theme:"real-estate",exposure:.35,contrast:.1,temp:.05,sat:1.05,knee:.7,vib:.2},{id:"g.fitness",name:"Fitness",category:"Life",theme:"fitness",contrast:.45,sat:.9,temp:-.05,crush:.02,skin:.6},{id:"g.foodWarm",name:"Food Warm",category:"Food",theme:"food",contrast:.25,temp:.3,sat:1.15,vib:.3,satAt:[[10,30,1.15],[40,30,1.15]],skin:.3},{id:"g.foodFresh",name:"Food Fresh",category:"Food",theme:"food",exposure:.1,contrast:.2,sat:1.15,satAt:[[100,50,1.25],[0,25,1.1]],temp:.05},{id:"g.bakery",name:"Bakery",category:"Food",theme:"food",contrast:.15,temp:.4,sat:1.05,highs:[.05,.03,-.02],fade:.03},{id:"g.coffee",name:"Coffee",category:"Food",theme:"food",contrast:.3,temp:.3,sat:.85,exposure:-.1,shadows:[.03,.01,-.02]},{id:"g.dessert",name:"Dessert",category:"Food",theme:"food",exposure:.15,contrast:.05,tint:.15,sat:1.1,fade:.03},{id:"g.darkFood",name:"Dark Food",category:"Food",theme:"food",contrast:.45,exposure:-.25,sat:1.05,crush:.03,temp:.15},{id:"g.product",name:"Product Pop",category:"Food",theme:"tech",contrast:.3,sat:1.2,vib:.35,knee:.75},{id:"g.tropical",name:"Tropical",category:"Travel",theme:"travel",contrast:.25,temp:.1,sat:1.25,hue:[[200,40,-12]],satAt:[[180,50,1.35]]},{id:"g.mountain",name:"Mountain Air",category:"Travel",theme:"nature",contrast:.3,temp:-.15,sat:1.05,satAt:[[210,50,1.2]],highs:[0,.01,.03]},{id:"g.city",name:"City Day",category:"Travel",theme:"city",contrast:.3,sat:1,temp:-.05,shadows:[-.02,0,.03],highs:[.03,.02,0]},{id:"g.autumn",name:"Autumn",category:"Travel",theme:"nature",contrast:.2,temp:.3,sat:1.1,hue:[[90,50,-30]],satAt:[[30,40,1.3]]},{id:"g.winter",name:"Winter",category:"Travel",theme:"nature",exposure:.15,contrast:.15,temp:-.35,sat:.8,highs:[0,.02,.05]},{id:"g.safari",name:"Safari",category:"Travel",theme:"travel",contrast:.25,temp:.45,sat:.95,satAt:[[100,50,.8]],highs:[.05,.03,-.03]},{id:"g.seaside",name:"Seaside",category:"Travel",theme:"travel",exposure:.15,contrast:.1,temp:-.05,sat:1.1,satAt:[[195,40,1.3]],fade:.02},{id:"g.neonNight",name:"Neon Night",category:"Night",theme:"city-night",contrast:.35,sat:1.3,temp:-.2,tint:.25,shadows:[0,0,.06],highs:[.06,0,.05]},{id:"g.streetLights",name:"Street Lights",category:"Night",theme:"city-night",contrast:.3,temp:.2,sat:1.1,shadows:[-.02,.01,.05],highs:[.08,.04,-.02]},{id:"g.midnight",name:"Midnight",category:"Night",theme:"city-night",exposure:-.2,contrast:.35,temp:-.45,sat:.9,crush:.02},{id:"g.concert",name:"Concert",category:"Night",theme:"music",contrast:.45,sat:1.35,tint:.2,crush:.03,highs:[.05,0,.04]},{id:"g.party",name:"Party",category:"Night",theme:"music",contrast:.35,sat:1.3,tint:.35,temp:.1,highs:[.06,0,.05]},{id:"g.gamer",name:"Gamer RGB",category:"Night",theme:"gaming",contrast:.4,sat:1.4,tint:.3,temp:-.3,shadows:[.02,0,.08]},{id:"g.sportsNight",name:"Stadium",category:"Night",theme:"sports",contrast:.4,sat:1.15,temp:-.1,highs:[.02,.03,.04],crush:.02},{id:"g.bwSoft",name:"B&W Soft",category:"Mono",theme:"portrait",mono:[.3,.59,.11],contrast:-.1,fade:.05},{id:"g.bwHigh",name:"B&W High Contrast",category:"Mono",theme:"sports",mono:[.35,.55,.1],contrast:.8,crush:.04},{id:"g.bwRedFilter",name:"B&W Red Filter",category:"Mono",theme:"nature",mono:[.75,.25,0],contrast:.4},{id:"g.sepia",name:"Sepia",category:"Mono",theme:"portrait",mono:[.3,.59,.11],contrast:.1,shadows:[.05,.02,-.04],highs:[.08,.05,-.02],fade:.04},{id:"g.selenium",name:"Selenium",category:"Mono",theme:"city",mono:[.3,.6,.1],contrast:.3,shadows:[.02,-.01,.04],highs:[.02,.01,0]},{id:"g.cyanotype",name:"Cyanotype",category:"Mono",theme:"nature",mono:[.25,.55,.2],contrast:.2,shadows:[-.06,0,.08],highs:[-.02,.02,.06]},{id:"g.silverScreen",name:"Silver Screen",category:"Mono",theme:"fashion",mono:[.3,.6,.1],contrast:.45,knee:.85,fade:.02},{id:"g.duotoneNeon",name:"Duotone Neon",category:"Mono",theme:"gaming",mono:[.3,.6,.1],contrast:.4,shadows:[.1,-.05,.25],highs:[.05,.25,.2]},{id:"g.duotoneSunset",name:"Duotone Sunset",category:"Mono",theme:"music",mono:[.3,.6,.1],contrast:.35,shadows:[.2,-.02,.12],highs:[.15,.08,-.08]}].map(({id:e,name:t,category:o,theme:u,...c})=>({id:e,name:t,category:o,theme:u,fn:e=>(function(e,t){let o=2**(t.exposure??0),u=e[0]*o,c=e[1]*o,f=e[2]*o,m=t.temp??0,d=t.tint??0;if(u=u*(1+.09*m)*(1+.03*d),c*=1-.06*d,f=f*(1-.11*m)*(1+.03*d),t.gamma&&(u=r(u)**t.gamma[0],c=r(c)**t.gamma[1],f=r(f)**t.gamma[2]),t.hue?.length||t.satAt?.length){let[e,l,o]=n([r(u),r(c),r(f)]);for(let[r,a,n]of t.hue??[])e=(e+n*i(e,r,a)+360)%360;for(let[n,o,s]of t.satAt??[])l=r(l*a(1,s,i(e,n,o)));[u,c,f]=function([e,t,r]){let a=r*t,n=a*(1-Math.abs(e/60%2-1)),i=r-a,l=Math.floor(e/60)%6,[o,s,u]=0===l?[a,n,0]:1===l?[n,a,0]:2===l?[0,a,n]:3===l?[0,n,a]:4===l?[n,0,a]:[a,0,n];return[o+i,s+i,u+i]}([e,l,o])}let h=.2126*u+.7152*c+.0722*f,p=t.sat??1,v=r(u),g=r(c),y=r(f),b=Math.max(v,g,y),x=b<=0?0:(b-Math.min(v,g,y))/b,w=1+(t.vib??0)*(1-x);if(u=h+(u-h)*p*w,c=h+(c-h)*p*w,f=h+(f-h)*p*w,t.mono){let e=t.mono,a=r((u*e[0]+c*e[1]+f*e[2])/(e[0]+e[1]+e[2]));u=a,c=a,f=a}if(t.bleach){let e=.2126*u+.7152*c+.0722*f,r=t=>e<.5?2*t*e:1-2*(1-t)*(1-e),n=r(u),i=r(c),l=r(f);u=a(u,a(e,n,.55),t.bleach),c=a(c,a(e,i,.55),t.bleach),f=a(f,a(e,l,.55),t.bleach)}if(t.cross){let e=t.cross,n=(e,t)=>l(r(e),t,.5),i=a(u,n(u,.6),e),o=a(c,1.03*n(c,.35),e),s=a(f,.12+.7*n(f,-.6),e);u=i,c=o,f=s}if(t.night){let e=t.night,r=.2126*u+.7152*c+.0722*f,n=.45*r+.1*u,i=.6*r+.12*c,l=.9*r+.25*f;u=a(u,.62*n,e),c=a(c,.62*i,e),f=a(f,.62*l,e)}if(t.shadows||t.mids||t.highs){let e=r(.2126*u+.7152*c+.0722*f),a=(1-e)**2,n=e**2,i=Math.max(0,1-a-n),l=t.shadows??[0,0,0],o=t.mids??[0,0,0],s=t.highs??[0,0,0];u=u+l[0]*a+o[0]*i+s[0]*n,c=c+l[1]*a+o[1]*i+s[1]*n,f=f+l[2]*a+o[2]*i+s[2]*n}let M=s(u,c,f,t),k=(t.skin??.6)*function(e){let[t,a,l]=n(e);return i(t,25,25)*r((a-.08)/.12)*r((.75-a)/.2)*r((l-.18)/.15)}([r(e[0]),r(e[1]),r(e[2])]);if(k>0&&!t.mono){let r=s(e[0]*o,e[1]*o,e[2]*o,t);M[0]=a(M[0],r[0],.7*k),M[1]=a(M[1],r[1],.7*k),M[2]=a(M[2],r[2],.7*k)}return M[0]=r(M[0]),M[1]=r(M[1]),M[2]=r(M[2]),M})(e,c)}));var c=e.i(963144);let f=e=>.2126*e[0]+.7152*e[1]+.0722*e[2],m=(e,t)=>{let r=f(e);return[r+(e[0]-r)*t,r+(e[1]-r)*t,r+(e[2]-r)*t]},d=(e,r)=>{let a=(0,t.clamp01)(e);return a+(a*a*(3-2*a)-a)*r},h=(e,t)=>[d(e[0],t),d(e[1],t),d(e[2],t)],p=(e,t,r=1)=>e.map(e=>t+e*(r-t)),v=(e,t)=>[e[0]*t[0],e[1]*t[1],e[2]*t[2]],g=(e,t,r,a)=>{let n=f(e),i=Math.max(0,1-2*n),l=Math.max(0,2*n-1);return[e[0]+(t[0]*i+r[0]*l)*a,e[1]+(t[1]*i+r[1]*l)*a,e[2]+(t[2]*i+r[2]*l)*a]},y=[{id:"warmPhone",name:"Warm Phone",fn:e=>m(p(v(h(e,.15),[1.05,1,.92]),.02),1.08)},{id:"clean",name:"Clean",fn:e=>m(h(e,.25),1.06)},{id:"softContrast",name:"Soft Contrast",fn:e=>m(p(h(e,.35),.04,.97),.95)},{id:"coolTech",name:"Cool Tech",fn:e=>g(m(h(v(e,[.94,1,1.08]),.3),.9),[-.05,.02,.08],[0,.02,.04],1)},{id:"film90s",name:"90s Film",fn:e=>m(p(g(v(h(e,.2),[1.06,1.02,.9]),[0,.04,.02],[.05,.02,-.03],1),.06,.95),.85)},{id:"juicy",name:"Juicy Product",fn:e=>{let t,r=f(e),a=Math.max(e[0],e[1],e[2])-Math.min(e[0],e[1],e[2]),n=e[0]>e[1]&&e[1]>e[2]?.5:1,i=m(e,1+.45*(1-a)*n);return h([(t=[r,r,r])[0]+(i[0]-t[0])*1,t[1]+(i[1]-t[1])*1,t[2]+(i[2]-t[2])*1],.2)}},{id:"bwContrast",name:"B&W Contrast",fn:e=>{let t=d(.3*e[0]+.59*e[1]+.11*e[2],.6);return[t,t,t]}},{id:"night",name:"Night",fn:e=>m(v(h(e,.2),[.78,.88,1.12]).map(e=>.85*e),.7)},{id:"pastel",name:"Pastel",fn:e=>m(p(v(e,[1.02,1,1.04]),.08,.98),.8)},{id:"tealOrange",name:"Teal & Orange",fn:e=>g(h(e,.25),[-.06,.03,.07],[.08,.02,-.07],1)},...u],b=new Map,x=new Map,w=new Map,M=new Map,k=new Map,P=new WeakMap,S=null,E=0,_=0,A=0,T=0,C=!1;function I(e){return(k.get(e)??0)>0}function D(e,t,r){e.delete(t),e.set(t,r)}function L(e,r,a=t.LUT_SIZE){if(e===a)return(0,t.cubeFromBytes)(e,r);let n=e-1,i=a-1,l=new Float32Array(a*a*a*3),o=1/255,s=0;for(let u=0;u<a;u++){let c=u/i*n,f=Math.floor(c),m=Math.min(f+1,n),d=c-f,h=f*e,p=m*e;for(let u=0;u<a;u++){let c=u/i*n,f=Math.floor(c),m=Math.min(f+1,n),v=c-f,g=(h+f)*e,y=(h+m)*e,b=(p+f)*e,x=(p+m)*e;for(let e=0;e<a;e++){let a=e/i*n,u=Math.floor(a),c=Math.min(u+1,n),f=a-u,m=(g+u)*3,h=(g+c)*3,p=(y+u)*3,w=(y+c)*3,M=(b+u)*3,k=(b+c)*3,P=(x+u)*3,S=(x+c)*3;for(let e=0;e<3;e++){let a=((r[m+e]*(1-f)+r[h+e]*f)*(1-v)+(r[p+e]*(1-f)+r[w+e]*f)*v)*(1-d)+((r[M+e]*(1-f)+r[k+e]*f)*(1-v)+(r[P+e]*(1-f)+r[S+e]*f)*v)*d;l[s++]=(0,t.clamp01)(a*o)}}}}return{size:a,data:l}}function R(e,t){for(let[r,a]of w){if(E<=e&&w.size<=t)break;!I(r)&&(w.delete(r),E-=a.bytes,T++)}}function F(e){for(let[t,r]of x){if(_<=e)break;!I(t)&&(x.delete(t),_-=r.bytes,T++)}}function O(e,t,r,a){let n=w.get(e);n&&(E-=n.bytes,w.delete(e));let i=t.data.byteLength;w.set(e,{cube:t,bytes:i,sourceSize:r,sourceDigest:a}),E+=i,R(0x1000000,32)}function N(e){k.set(e,(k.get(e)??0)+1);let t=!1;return()=>{if(t)return;t=!0;let r=(k.get(e)??0)-1;if(r>0)return void k.set(e,r);if(k.delete(e),C){for(let[e,t]of(0===k.size&&(C=!1),R(0,0),F(0),M))t&&I(t)||M.delete(e);return}(E>0x1000000||w.size>32)&&R(0x1000000,32),_>0x1000000&&F(0x1000000)}}function z(e,t){if(!e)return t();let r=S;S=e;try{return t()}finally{S=r}}function q(e,t){return P.get(e)?.get(t)}function B(){for(let[e,t]of(b.clear(),R(0,0),F(0),M))t&&I(t)||M.delete(e);C=k.size>0}function H(e,t){for(M.delete(e),M.set(e,t);M.size>64;){let e=M.keys().next().value;if(void 0===e)break;M.delete(e)}}function U(e){if("string"!=typeof e||0===e.length)return null;let r=M.get(e);if(void 0!==r){if(D(M,e,r),null===r)return null;S?.pin(r);let a=w.get(r);if(a)return D(w,r,a),r;let n=(0,t.decodeCubeBytes)(e);if(!n)return M.delete(e),null;let i=r.startsWith("lut:custom:")?r.slice(11).split("~")[0]:"";return O(r,L(n.size,n.bytes),n.size,i),r}let a=(0,t.decodeCubeBytes)(e);if(!a)return H(e,null),null;A++;let n=(0,t.digestCubeBytes)(a.size,a.bytes,"srgb"),i=`lut:custom:${n}`,l=i,o=1;for(;w.has(l)&&!function(e,t,r,a){if(e.sourceSize!==t||e.sourceDigest!==a)return!1;if(t===e.cube.size&&e.cube.data.length===r.length){for(let t=0;t<r.length;t++)if(Math.round(255*e.cube.data[t])!==r[t])return!1}return!0}(w.get(l),a.size,a.bytes,n);)l=`${i}~${o++}`;S?.pin(l);let s=w.get(l);return s?D(w,l,s):O(l,L(a.size,a.bytes),a.size,n),H(e,l),l}function W(e){if(e.startsWith("lut:look:"))return function(e){let r=b.get(e);if(r)return r;let a=y.find(t=>t.id===e);if(!a)return null;let n=(0,t.buildCube)((e,t,r)=>a.fn([e,t,r]));return b.set(e,n),n}(e.slice(9));if(e.startsWith("lut:custom:")){let t=w.get(e);return t?(D(w,e,t),t.cube):null}return null}function G(e){e.startsWith("lut:")&&S?.pin(e);let r=x.get(e);if(r)return D(x,e,r),r.strip;let a=W(e);if(!a)return null;let n=(0,t.cubeToStrip)(a),i={width:a.size*a.size,height:a.size,pixels:n},l=n.byteLength;return x.set(e,{strip:i,bytes:l}),_+=l,F(0x1000000),i}(0,c.onMemoryPressure)(()=>{B()}),e.s(["LOOKS",0,y,"attachCustomLutPayload",0,function(e,t,r){if(!t||!r)return;let a=P.get(e);a||(a=new Map,P.set(e,a)),a.set(t,r)},"copyAttachedCustomLutPayloads",0,function(e,t){let r=P.get(e);if(!r||0===r.size)return;let a=P.get(t);for(let[e,n]of(a||(a=new Map,P.set(t,a)),r))a.set(e,n)},"createLutLease",0,function(){let e=new Map,t=!1;return{pin(r){t||!r||e.has(r)||e.set(r,N(r))},release(){if(t)return;t=!0;let r=[...e.values()];for(let t of(e.clear(),r))t()},get size(){return e.size},get ids(){return new Set(e.keys())}}},"customLutTextureId",0,U,"getAttachedCustomLutPayload",0,q,"getCubeForTextureId",0,W,"getLutStrip",0,G,"hashString",0,function(e){return(0,t.hashStringFull)(e)},"lookTextureId",0,function(e){let t=`lut:look:${e}`;return S?.pin(t),t},"pinPassLuts",0,function(e,t=S){if(t){for(let r of e)if(r.textures){for(let e of r.textures)if("string"==typeof e&&e.startsWith("lut:")&&(t.pin(e),e.startsWith("lut:custom:")&&!w.has(e))){let a=q(r,e);a&&z(t,()=>{U(a)})}}}},"rehydrateLutStrip",0,function(e,t){let r=G(e);if(r)return r;if(!e.startsWith("lut:custom:")||!t)return null;S?.pin(e);let a=N(e);try{let r=U(t);if(r!==e)return null;return G(r)}finally{a()}},"releaseUnpinnedCustomLuts",0,B,"runWithLutLease",0,z],724978)},971110,e=>{"use strict";let t="gaussian-blur";function r({sigmaX:e,sigmaY:a}){let n=Math.max(e,a);if(n<.001)return[];let i=Math.min(8,Math.max(1,Math.ceil(n*n/1600))),l=e/Math.sqrt(i),o=a/Math.sqrt(i),s=Math.max(1,l/10),u=Math.max(1,o/10),c=[];for(let e=0;e<i;e++)c.push({shader:t,uniforms:{u_sigma:l,u_step:s,u_direction:[1,0]}}),c.push({shader:t,uniforms:{u_sigma:o,u_step:u,u_direction:[0,1]}});return c}function a({intensity:e,resolution:t,reference:r}){return e/5*(t/r)}function n(e){let t=e.intensity,r="number"==typeof t?t:Number.parseFloat(String(t));return Number.isFinite(r)?Math.min(100,Math.max(0,r)):15}e.s(["blurEffectDefinition",0,{type:"blur",name:"Blur",category:"Style",keywords:["blur","soft","defocus"],params:[{key:"intensity",label:"Intensity",type:"number",default:15,min:0,max:100,step:1}],renderer:{passes:[{shader:t,uniforms:({effectParams:e,width:t})=>({u_sigma:Math.max(a({intensity:n(e),resolution:t,reference:1920}),.001),u_step:1,u_direction:[1,0]})},{shader:t,uniforms:({effectParams:e,height:t})=>({u_sigma:Math.max(a({intensity:n(e),resolution:t,reference:1080}),.001),u_step:1,u_direction:[0,1]})}],buildPasses:({effectParams:e,width:t,height:i})=>{let l=n(e);return r({sigmaX:a({intensity:l,resolution:t,reference:1920}),sigmaY:a({intensity:l,resolution:i,reference:1080})})}}},"buildGaussianBlurPasses",0,r,"intensityToSigma",0,a])},901364,e=>{"use strict";let t=new Map;e.s(["defineShaderSource",0,function({id:e,wgsl:r}){t.get(e)!==r&&t.set(e,r)},"getShaderSource",0,function(e){return t.get(e)}])},419549,e=>{"use strict";var t=e.i(901364);let r={time:0,duration:0,progress:0,frame:0};e.s(["bool",0,function(e,t){let r=e[t];return+(!0===r||"true"===r)},"defineShaderEffect",0,function({type:e,name:a,keywords:n,category:i,params:l,shader:o,wgsl:s,pack:u,hidden:c,textures:f,thumbnailParams:m}){let d=o??e;return(0,t.defineShaderSource)({id:d,wgsl:s}),{type:e,name:a,keywords:n,category:i,params:l,hidden:c,thumbnailParams:m,shaders:[{id:d,wgsl:s}],renderer:{passes:[],buildPasses:e=>{let t={...e,t:e.time??r,p:e.effectParams},a={shader:d,uniforms:{u_time:t.t.time,u_progress:t.t.progress,u_frame:t.t.frame,u_params:u(t).slice(0,32)}},n=f?.(t);return n&&n.length>0&&(a.textures=n),[a]}}}},"num",0,function(e,t,r=0){let a=e[t],n="number"==typeof a?a:Number.parseFloat(String(a));return Number.isFinite(n)?n:r},"numberParam",0,function(e,t,r,a,n,i,l={}){return{key:e,label:t,type:"number",default:r,min:a,max:n,step:i,keyframable:!0,...l}},"rgb",0,function(e,t,r){let a=e[t];if("string"!=typeof a)return r;let n=/^#?([0-9a-f]{6})/i.exec(a.trim());if(!n)return r;let i=Number.parseInt(n[1],16);return[(i>>16&255)/255,(i>>8&255)/255,(255&i)/255]}])},566290,e=>e.a(async(t,r)=>{try{var a=e.i(804427),n=e.i(724978),i=e.i(68207),l=e.i(901364),o=e.i(419549),s=t([a]);[a]=s.then?(await s)():s;let p="studio.color",v={adjustment:"adjustmentEnabled",filter:"filterEnabled"};function u(e,t){return!1!==e[v[t]]}let g=`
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
}`,x=`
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
}`,w=`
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
}`,M=[{id:p,wgsl:g},{id:`${p}.curves`,wgsl:y},{id:`${p}.hsl`,wgsl:b},{id:`${p}.wheels`,wgsl:x},{id:`${p}.look`,wgsl:w}];for(let e of M)(0,l.defineShaderSource)(e);let k=[{value:"none",label:"None"},...n.LOOKS.map(e=>({value:e.id,label:e.name})),{value:"custom",label:"Imported LUT"}];function c(e){return!!(e&&"string"==typeof e.look)}function f(e){if(!u(e,"filter"))return null;let t="string"==typeof e.look?e.look:"none";return"none"===t?null:"custom"===t?"string"==typeof e.lutData&&e.lutData?(0,n.customLutTextureId)(e.lutData):null:(0,n.lookTextureId)(t)}let P=["m","r","g","b"],S=[0,25,50,75,100],E=(e,t)=>`curve${e.toUpperCase()}${t}`,_=[{id:"red",label:"Red",swatch:"#ef4444"},{id:"orange",label:"Orange",swatch:"#f97316"},{id:"yellow",label:"Yellow",swatch:"#eab308"},{id:"green",label:"Green",swatch:"#22c55e"},{id:"aqua",label:"Aqua",swatch:"#06b6d4"},{id:"blue",label:"Blue",swatch:"#3b82f6"},{id:"purple",label:"Purple",swatch:"#e8a33d"},{id:"magenta",label:"Magenta",swatch:"#d946ef"}],A=(e,t)=>`hsl${e.toUpperCase()}_${t}`,T=[{id:"lift",label:"Shadows"},{id:"gamma",label:"Midtones"},{id:"gain",label:"Highlights"}],C=(e,t)=>`wheel${e[0].toUpperCase()}${e.slice(1)}${"level"===t?"Level":t.toUpperCase()}`,I=[(0,o.numberParam)("exposure","Exposure",0,-3,3,.05),(0,o.numberParam)("contrast","Contrast",0,-100,100,1),(0,o.numberParam)("highlights","Highlights",0,-100,100,1),(0,o.numberParam)("shadows","Shadows",0,-100,100,1),(0,o.numberParam)("whites","Whites",0,-100,100,1),(0,o.numberParam)("blacks","Blacks",0,-100,100,1),(0,o.numberParam)("temperature","Temperature",0,-100,100,1),(0,o.numberParam)("tint","Tint",0,-100,100,1),(0,o.numberParam)("saturation","Saturation",0,-100,100,1),(0,o.numberParam)("vibrance","Vibrance",0,-100,100,1),...P.flatMap(e=>S.map((t,r)=>(0,o.numberParam)(E(e,r),`Curve ${e} ${t}`,t,0,100,1))),...["h","s","l"].flatMap(e=>_.map(t=>(0,o.numberParam)(A(e,t.id),`${t.label} ${e}`,0,-100,100,1))),...T.flatMap(e=>[(0,o.numberParam)(C(e.id,"x"),`${e.label} x`,0,-1,1,.01),(0,o.numberParam)(C(e.id,"y"),`${e.label} y`,0,-1,1,.01),(0,o.numberParam)(C(e.id,"level"),`${e.label} level`,0,-100,100,1)]),{key:"look",label:"Look",type:"select",default:"none",options:k},(0,o.numberParam)("lookIntensity","Look intensity",100,0,100,1),(0,o.numberParam)("vignette","Vignette",0,0,100,1)],D={basic:["exposure","contrast","highlights","shadows","whites","blacks"],balance:["temperature","tint"],saturation:["saturation","vibrance"],curves:P.flatMap(e=>S.map((t,r)=>E(e,r))),hsl:["h","s","l"].flatMap(e=>_.map(t=>A(e,t.id))),wheels:T.flatMap(e=>[C(e.id,"x"),C(e.id,"y"),C(e.id,"level")]),look:["look","lookIntensity","vignette","lutData","lutName"]},L=Object.fromEntries(I.map(e=>[e.key,e.default]));function m(e,t){return D[e].every(e=>{if("lutData"===e||"lutName"===e||"lookIntensity"===e)return!0;let r=L[e],a=t[e]??r;return"number"==typeof r?1e-6>Math.abs((0,o.num)(t,e,r)-r):a===r})}function d(e,t){return(0,a.hasEffectParamAnimation)({animations:t?.animations,effectId:t?.effectId,paramKeys:D[e]})}let R=Object.values(D).flat();function h(e,t){let r={...t};for(let t of D[e])t in L?r[t]=L[t]:delete r[t];return r}e.s(["ALL_COLOR_PARAM_KEYS",0,R,"COLOR_COMPONENT_ENABLED_PARAM",0,v,"COLOR_EFFECT_TYPE",0,p,"COLOR_GROUP_KEYS",0,D,"CURVE_CHANNELS",0,P,"CURVE_X",0,S,"HSL_RANGES",0,_,"WHEELS",0,T,"buildLookDragParams",0,function(e){if("none"===e.kind)return{look:"none"};if("builtin"===e.kind)return{look:e.lookId,...void 0!==e.lookIntensity?{lookIntensity:e.lookIntensity}:{}};let t=(0,n.customLutTextureId)(e.lutData);return t?{look:"custom",lutData:e.lutData,lutName:e.lutName||"Imported LUT",lutDigest:t,...void 0!==e.lookIntensity?{lookIntensity:e.lookIntensity}:{}}:null},"colorComponentEnabled",0,u,"colorEffect",0,{type:p,name:"Color",keywords:["color","adjust","lut","look","curves","hsl","wheels","цвет"],category:"Color",hidden:!0,params:I,shaders:M,validateResources:function(e){if(!u(e,"filter"))return[];let t="string"==typeof e.look?e.look:"none";if("custom"!==t)return[];let r="string"==typeof e.lutName&&e.lutName.trim()?` \xab${e.lutName.trim()}\xbb`:"";return"string"!=typeof e.lutData||0===e.lutData.trim().length?[{resource:"custom-lut",reason:"missing-lut-data",message:`Custom LUT${r} in Color is missing its LUT data. Re-import the .cube file or set Look to None.`}]:null===(0,n.customLutTextureId)(e.lutData)?[{resource:"custom-lut",reason:"corrupt-lut-data",message:`Custom LUT${r} in Color has damaged or invalid LUT data. Re-import the .cube file or set Look to None.`}]:[]},renderer:{passes:[],buildPasses:function(e){let t=e.effectParams,r=u(t,"adjustment"),a=(e,t,r)=>({shader:e,uniforms:{u_time:0,u_progress:0,u_frame:0,u_params:t.slice(0,32)},...r&&r.length>0?{textures:r}:{}}),l=[(0,o.num)(t,"exposure",0),1+(0,o.num)(t,"contrast",0)/100,1+(0,o.num)(t,"saturation",0)/100,(0,o.num)(t,"vibrance",0)/100,(0,o.num)(t,"temperature",0)/100,(0,o.num)(t,"tint",0)/100,(0,o.num)(t,"highlights",0)/100,(0,o.num)(t,"shadows",0)/100,(0,o.num)(t,"whites",0)/100,(0,o.num)(t,"blacks",0)/100],s=[];if(r&&l.some((e,t)=>e!==+(1===t||2===t))&&s.push(a(p,l)),r&&!m("curves",t)){let e=(e,r)=>(0,o.num)(t,E(e,r),S[r])/100;s.push(a(`${p}.curves`,[...[0,1,2,3].map(t=>e("m",t)),...[0,1,2,3].map(t=>e("r",t)),...[0,1,2,3].map(t=>e("g",t)),...[0,1,2,3].map(t=>e("b",t)),e("m",4),e("r",4),e("g",4),e("b",4)]))}if(r&&!m("hsl",t)){let e=e=>_.map(r=>(0,o.num)(t,A(e,r.id),0)/100);s.push(a(`${p}.hsl`,[...e("h"),...e("s"),...e("l")]))}r&&!m("wheels",t)&&s.push(a(`${p}.wheels`,T.flatMap(e=>[(0,o.num)(t,C(e.id,"x"),0),(0,o.num)(t,C(e.id,"y"),0),(0,o.num)(t,C(e.id,"level"),0)/200,0])));let c=f(t),d=r?(0,o.num)(t,"vignette",0)/100:0;if(c||d>0){let e=a(`${p}.look`,[d,(0,o.num)(t,"lookIntensity",100)/100,i.LUT_SIZE,+!!c],c?[c]:void 0);c&&"custom"===t.look&&"string"==typeof t.lutData&&t.lutData.length>0&&(0,n.attachCustomLutPayload)(e,c,t.lutData),s.push(e)}return s},staticPasses:!0}},"colorLutTextureId",0,f,"curveKey",0,E,"hslKey",0,A,"isColorGroupAnimated",0,d,"isColorGroupDirty",0,function(e,t,r){return!m(e,t)||d(e,r)},"isColorGroupNeutral",0,m,"isLookPatch",0,c,"replaceLookParams",0,function({existingParams:e,enclosingEnabled:t,selection:r}){let a={...e};if(delete a.lutDigest,"none"===r.kind)return a.look="none",{params:a,enclosingEnabled:t};let n=t&&u(e,"adjustment");return!1===a[v.filter]&&(a[v.filter]=!0),n||(a[v.adjustment]=!1),"builtin"===r.kind?a.look=r.lookId:(a.look="custom",a.lutData=r.lutData,a.lutName=r.lutName),void 0!==r.lookIntensity&&(a.lookIntensity=r.lookIntensity),{params:a,enclosingEnabled:!0}},"resetAllColorParams",0,function(e){let t={...e};for(let e of Object.keys(D))t=h(e,t);return t},"resetColorGroup",0,h,"resolveLookSelection",0,function(e,t){if(!c(e))return null;let r=e.look,a="number"==typeof e.lookIntensity&&Number.isFinite(e.lookIntensity)?e.lookIntensity:void 0;if("none"===r)return{kind:"none"};if("custom"===r){let r="string"==typeof e.lutData?e.lutData:"";if(!r)return null;let i=t?.strictCustomDecode??!0,l=(0,n.customLutTextureId)(r);if(i&&!l||"string"==typeof e.lutDigest&&e.lutDigest.length>0&&e.lutDigest!==l)return null;let o="string"==typeof e.lutName&&e.lutName.trim().length>0?e.lutName:"Imported LUT";return{kind:"custom",lutData:r,lutName:o,lutDigest:l??"",...void 0!==a?{lookIntensity:a}:{}}}return r?{kind:"builtin",lookId:r,...void 0!==a?{lookIntensity:a}:{}}:null},"wheelKey",0,C]),r()}catch(e){r(e)}},!1),681390,e=>{"use strict";var t=e.i(419549);let r="Camera",a="Light",n="Style",i="Retro",l=`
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
}`,o=(0,t.defineShaderEffect)({type:"studio.zoomPunch",name:"Zoom Punch",keywords:["zoom","punch","наезд","зум","пунч"],category:r,params:[(0,t.numberParam)("amount","Amount, %",15,0,60,1),(0,t.numberParam)("attack","Speed, s",.12,.02,1,.01),(0,t.numberParam)("blur","Motion blur",.6,0,1,.05),(0,t.numberParam)("centerX","Center X",50,0,100,1),(0,t.numberParam)("centerY","Center Y",45,0,100,1)],wgsl:l,pack:({p:e})=>[(0,t.num)(e,"amount",15)/100,(0,t.num)(e,"attack",.12),(0,t.num)(e,"blur",.6),0,(0,t.num)(e,"centerX",50)/100,(0,t.num)(e,"centerY",45)/100],thumbnailParams:{attack:.5}}),s=`
fn effect(uv: vec2f) -> vec4f {
    let amount = P0().x;
    let zoom_out = P0().y;
    let drift = P0().z;
    let e = ease_in_out_sine(fx.progress);
    let k = select(e, 1.0 - e, zoom_out > 0.5);
    let s = 1.0 + amount * k;
    let c = vec2f(0.5 + drift * (e - 0.5), 0.5);
    return src_bounded(zoom_uv(uv, c, s));
}`,u=(0,t.defineShaderEffect)({type:"studio.kenBurns",name:"Slow Push-In",keywords:["ken burns","push","наезд","дыхание"],category:r,params:[(0,t.numberParam)("amount","Amount, %",8,0,40,1),{key:"zoomOut",label:"Zoom out",type:"boolean",default:!1},(0,t.numberParam)("drift","Drift, %",2,-10,10,.5)],wgsl:s,pack:({p:e})=>[(0,t.num)(e,"amount",8)/100,(0,t.bool)(e,"zoomOut"),(0,t.num)(e,"drift",2)/100]}),c=`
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
}`,f=(0,t.defineShaderEffect)({type:"studio.shake",name:"Shake",keywords:["shake","impact","тряска","удар"],category:r,params:[(0,t.numberParam)("amplitude","Amount, %",2.5,0,10,.1),(0,t.numberParam)("frequency","Frequency, Hz",12,.2,30,.1),(0,t.numberParam)("rotation","Rotation, °",1.5,0,10,.1),(0,t.numberParam)("decay","Decay, s",.35,0,5,.05),(0,t.numberParam)("seed","Seed",0,0,99,1)],wgsl:c,pack:({p:e})=>[(0,t.num)(e,"amplitude",2.5)/100,(0,t.num)(e,"frequency",12),(0,t.num)(e,"rotation",1.5),(0,t.num)(e,"decay",.35),17.31*(0,t.num)(e,"seed",0)]}),m=(0,t.defineShaderEffect)({type:"studio.handheld",name:"Handheld",keywords:["handheld","drift","телефон","рука"],category:r,shader:"studio.shake",params:[(0,t.numberParam)("amplitude","Amount, %",.6,0,3,.05),(0,t.numberParam)("frequency","Frequency, Hz",.9,.1,5,.05),(0,t.numberParam)("rotation","Rotation, °",.3,0,3,.05),(0,t.numberParam)("seed","Seed",0,0,99,1)],wgsl:c,pack:({p:e})=>[(0,t.num)(e,"amplitude",.6)/100,(0,t.num)(e,"frequency",.9),(0,t.num)(e,"rotation",.3),0,17.31*(0,t.num)(e,"seed",0)+5]}),d=`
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
}`,h=(0,t.defineShaderEffect)({type:"studio.flash",name:"Flash",keywords:["flash","вспышка","белый"],category:a,params:[(0,t.numberParam)("strength","Amount",.9,0,1,.05),(0,t.numberParam)("length","Length, s",.2,.04,1.5,.01),(0,t.numberParam)("rate","Repeats per second",0,0,3,.5),{key:"color",label:"Color",type:"color",default:"#ffffff"}],wgsl:d,pack:({p:e})=>{let r=Math.min(3,Math.max(0,(0,t.num)(e,"rate",0)));return[(0,t.num)(e,"strength",.9),(0,t.num)(e,"length",.2),r>0?1/r:0,0,...(0,t.rgb)(e,"color",[1,1,1])]}}),p=`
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
}`,v=(0,t.defineShaderEffect)({type:"studio.zoomBlur",name:"Zoom Blur",keywords:["zoom blur","radial","рывок","зум"],category:r,params:[(0,t.numberParam)("amount","Amount",.25,0,.8,.01),(0,t.numberParam)("decay","Decay, s",0,0,3,.05),(0,t.numberParam)("centerX","Center X",50,0,100,1),(0,t.numberParam)("centerY","Center Y",50,0,100,1)],wgsl:p,pack:({p:e})=>[(0,t.num)(e,"amount",.25),(0,t.num)(e,"decay",0),(0,t.num)(e,"centerX",50)/100,(0,t.num)(e,"centerY",50)/100]}),g=`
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
}`,x=(0,t.defineShaderEffect)({type:"studio.glitch",name:"Glitch",keywords:["glitch","глитч","сбой","digital"],category:n,params:[(0,t.numberParam)("intensity","Amount",.6,0,1,.05),(0,t.numberParam)("frequency","Frequency",.5,0,1,.05),(0,t.numberParam)("split","Color split, %",.8,0,4,.05)],wgsl:b,pack:({p:e})=>[(0,t.num)(e,"intensity",.6),(0,t.num)(e,"frequency",.5),(0,t.num)(e,"split",.8)/100]}),w=`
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
}`,M=(0,t.defineShaderEffect)({type:"studio.grain",name:"Film Grain",keywords:["grain","film","зерно","плёнка","шум"],category:i,params:[(0,t.numberParam)("amount","Amount",.25,0,1,.01),(0,t.numberParam)("size","Size, px",1.5,.5,4,.1)],wgsl:w,pack:({p:e,height:r})=>[(0,t.num)(e,"amount",.25),(0,t.num)(e,"size",1.5)*Math.max(1,r/1920)]}),k=`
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
}`,P=(0,t.defineShaderEffect)({type:"studio.vignette",name:"Vignette",keywords:["vignette","виньетка","края"],category:a,params:[(0,t.numberParam)("intensity","Amount",.5,0,1,.01),(0,t.numberParam)("radius","Radius",.9,.2,1.5,.01),(0,t.numberParam)("softness","Softness",.6,.05,1.2,.01)],wgsl:k,pack:({p:e})=>[(0,t.num)(e,"intensity",.5),(0,t.num)(e,"radius",.9),(0,t.num)(e,"softness",.6)]}),S=`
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
}`,E=(0,t.defineShaderEffect)({type:"studio.vhs",name:"VHS",keywords:["vhs","кассета","ретро","retro"],category:i,params:[(0,t.numberParam)("amount","Amount",.7,0,1,.05),{key:"tracking",label:"Tracking band",type:"boolean",default:!0}],wgsl:S,pack:({p:e})=>[(0,t.num)(e,"amount",.7),(0,t.bool)(e,"tracking")]}),_=`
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
}`,A=(0,t.defineShaderEffect)({type:"studio.lightLeak",name:"Light Leak",keywords:["light leak","засветка","плёнка","тёплый"],category:a,params:[(0,t.numberParam)("amount","Amount",.6,0,1,.01),(0,t.numberParam)("speed","Speed",1,0,4,.1),{key:"color",label:"Color",type:"color",default:"#ff7326"}],wgsl:_,pack:({p:e})=>[(0,t.num)(e,"amount",.6),(0,t.num)(e,"speed",1),0,0,...(0,t.rgb)(e,"color",[1,.45,.15])]}),T=`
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
}`,C=(0,t.defineShaderEffect)({type:"studio.sharpen",name:"Sharpen",keywords:["sharpen","резкость","чёткость"],category:n,params:[(0,t.numberParam)("amount","Amount",.6,0,3,.05),(0,t.numberParam)("radius","Radius, px",1.5,.5,6,.1)],wgsl:T,pack:({p:e,width:r})=>[(0,t.num)(e,"amount",.6),(0,t.num)(e,"radius",1.5)*Math.max(1,r/1080)]});e.s(["studioEffects",0,[o,v,f,m,h,x,y,M,E,P,C,A,u]])},502801,e=>{"use strict";let t=(e,t,r)=>0+(512*e+t)*256+r,r=(e,t)=>524288+256*t+e,a=(e,t)=>589824+256*e+t,n=[2126,7152,722],i=[["R",1,0,0],["Mg",1,0,1],["B",0,0,1],["Cy",0,1,1],["G",0,1,0],["Yl",1,1,0]];e.s(["BINS_LENGTH",0,590848,"CB_DIV",0,1.8556,"CB_SCALE",0,18556,"CHANNEL_B",0,3,"CHANNEL_G",0,2,"CHANNEL_R",0,1,"CHANNEL_Y",0,0,"CR_DIV",0,1.5748,"CR_SCALE",0,15748,"HIST_OFFSET",0,589824,"KB",0,.0722,"KG",0,.7152,"KR",0,.2126,"LEVELS",0,256,"LUMA_WEIGHTS",0,n,"PLOT_MARGIN",0,.06,"SKIN_TONE_ANGLE",0,123,"TARGET_HALF",0,.025,"VEC_GAIN",0,2600,"VEC_OFFSET",0,524288,"VEC_RADIUS",0,.62,"VEC_SIZE",0,256,"WAVE_COLS",0,512,"WAVE_GAIN",0,60,"barTargets",0,function(e=.75){return i.map(([t,r,a,n])=>{var i,l;let o,{cb:s,cr:u}={y:o=.2126*(i=r*e)+a*e*.7152+.0722*(l=n*e),cb:(l-o)/1.8556,cr:(i-o)/1.5748};return{id:t,cb:s,cr:u,angle:(180*Math.atan2(u,s)/Math.PI+360)%360}})},"histIndex",0,a,"measureFrame",0,function({pixels:e,width:i,height:l,columns:o=512,stepX:s=1,stepY:u=1}){let c=new Uint32Array(590848),f=Math.max(1,Math.min(512,Math.round(o))),m=Math.max(1,Math.floor(i/s)),d=Math.max(1,Math.floor(l/u)),h=0;for(let o=0;o<d;o++){let d=Math.min(l-1,o*u+(u>>1));for(let l=0;l<m;l++){let o=Math.min(i-1,l*s+(s>>1)),u=(d*i+o)*4,m=e[u],p=e[u+1],v=e[u+2],g=function(e,t,r){let a=n[0]*e+n[1]*t+n[2]*r;return{y:Math.min(255,Math.floor((a+5e3)/1e4)),cb:Math.min(255,Math.floor((1e4*r-a+2375168)/18556)),cr:Math.min(255,Math.floor((1e4*e-a+2015744)/15748))}}(m,p,v),y=g.y,b=Math.min(f-1,Math.floor(o*f/i));c[t(0,b,y)]++,c[t(1,b,m)]++,c[t(2,b,p)]++,c[t(3,b,v)]++,c[r(g.cb,g.cr)]++,c[a(0,y)]++,c[a(1,m)]++,c[a(2,p)]++,c[a(3,v)]++,h++}}return{counts:c,columns:f,samples:h,perColumn:h/f}},"playbackStep",0,function(e,t){return Math.max(1,Math.ceil(Math.max(e/960,t/540)))},"readout",0,function(e){let t=e.samples||1,r=r=>{let n=0;for(let i=0;i<256;i++)if((n+=e.counts[a(0,i)])>=t*r)return i/255*100;return 100},n=0,i=0;for(let r of[1,2,3])n=Math.max(n,e.counts[a(r,0)]/t),i=Math.max(i,e.counts[a(r,255)]/t);return{low:r(.01),median:r(.5),high:r(.99),crushed:n,clipped:i}},"skinToneDirection",0,()=>({cb:Math.cos(123*Math.PI/180),cr:Math.sin(123*Math.PI/180)}),"traceLevel",0,(e,t)=>1-Math.exp(-e*t),"vecIndex",0,r,"waveIndex",0,t])},609764,e=>{"use strict";var t=e.i(20215),r=e.i(393e3);let a="qTrack",n=new Map,i=({x:e,y:t},r)=>({x:e*Math.cos(r)-t*Math.sin(r),y:e*Math.sin(r)+t*Math.cos(r)}),l=e=>e*Math.PI/180,o=e=>Math.max(0,Math.min(1,e));function s(e,t,a,n=!1){if(!t)return e;let o=t.rotation??0,u=o?(0,r.cropFillScale)({rotation:o,sourceWidth:a.width,sourceHeight:a.height}):1;if(n){let{x:r,y:n}=i({x:(t.x+e.x*t.width-.5)*a.width,y:(t.y+e.y*t.height-.5)*a.height},-l(o));return{x:.5+r/(a.width*u),y:.5+n/(a.height*u)}}let{x:c,y:f}=i({x:(e.x-.5)*a.width,y:(e.y-.5)*a.height},l(o));return{x:(.5+c*u/a.width-t.x)/t.width,y:(.5+f*u/a.height-t.y)/t.height}}e.s(["COLOR_MASK_TRACK_KEY",0,a,"colorMaskJob",0,(e,t)=>`color-mask:${e}:${t}`,"colorMaskTrack",0,function(e){let t=e[a];if("string"!=typeof t||!t)return null;if(n.has(t))return n.get(t)??null;let r=null;try{let e=JSON.parse(t),a=e?.tracker?.samples;"string"==typeof e?.mediaId&&Array.isArray(a)&&a.length>1&&a.every(e=>Array.isArray(e)&&e.length>=5&&e.every(Number.isFinite)&&e[3]>0&&e[4]>0)&&(r=e)}catch{}return n.size>=12&&n.delete(n.keys().next().value),n.set(t,r),r},"trackedMaskPose",0,function(e,r){if(!r||e.mediaId!==r.mediaId)return null;let a=(0,t.trackBoxAt)(e.tracker,r.seconds);if(!a)return null;let[n,o]=e.tracker.frame;if(!(n>0&&o>0))return null;let u=s({x:a.cx,y:a.cy},r.crop,r),c=(e,t)=>{let c=i({x:e,y:t},l(a.angle)),f=s({x:a.cx+c.x/n,y:a.cy+c.y/o},r.crop,r);return{x:f.x-u.x,y:f.y-u.y}};return{at:u,u:c(a.w*n/2,0),v:c(0,a.h*o/2)}},"trackedRect",0,function(e,t,r,a,n){if(!(Math.abs(r.width)>1&&Math.abs(r.height)>1&&n.width&&n.height))return null;let u=[e,{x:e.x,y:t.y},{x:t.x,y:e.y},t].map(e=>{let{x:t,y:o}=i({x:e.x-r.cx,y:e.y-r.cy},-l(r.rotation));return s({x:t/r.width+.5,y:o/r.height+.5},a,n,!0)}),c=o(Math.min(...u.map(e=>e.x))),f=o(Math.min(...u.map(e=>e.y))),m=o(Math.max(...u.map(e=>e.x)))-c,d=o(Math.max(...u.map(e=>e.y)))-f;return m>=.025&&d>=.025?[c,f,m,d]:null}])},811511,e=>{"use strict";var t=e.i(502801),r=e.i(609764);let a=["hueHue","hueSat","hueLum","lumSat","satSat"],n=new Set(["hueHue","hueSat","hueLum"]),i={qHue:[0,0,360,1],qHueW:[360,0,360,1],qHueSoft:[12,0,90,1],qSatLo:[0,0,1,.001],qSatHi:[1,0,1,.001],qSatSoft:[.05,0,.5,.001],qLumLo:[0,0,1,.001],qLumHi:[1,0,1,.001],qLumSoft:[.05,0,.5,.001],qBlur:[0,0,100,1],qBlackClip:[0,0,1,.001],qWhiteClip:[1,0,1,.001]},l="windows",o="view",s={qHue:"Hue",qHueW:"Hue width",qHueSoft:"Hue softness",qSatLo:"Saturation low",qSatHi:"Saturation high",qSatSoft:"Saturation softness",qLumLo:"Luminance low",qLumHi:"Luminance high",qLumSoft:"Luminance softness",qBlur:"Matte blur",qBlackClip:"Black clip",qWhiteClip:"White clip"},u=[...a.map(e=>({key:e,label:e,type:"text",default:""})),{key:"qOn",label:"Color Mask",type:"boolean",default:!1},{key:"qInvert",label:"Invert",type:"boolean",default:!1},...Object.entries(i).map(([e,t])=>((e,t,[r,a,n,i])=>({key:e,label:t,type:"number",default:r,min:a,max:n,step:i}))(e,s[e]??e,t)),{key:r.COLOR_MASK_TRACK_KEY,label:"Track Color Mask",type:"text",default:""},{key:l,label:"Windows",type:"text",default:""}],c={hueCurves:[...a],qualifier:["qOn","qInvert",...Object.keys(i),r.COLOR_MASK_TRACK_KEY],windows:[l]};function f(e,t){let r=i[t],a=e[t],n="number"==typeof a?a:Number.parseFloat(String(a??""));return Number.isFinite(n)?Math.min(r[2],Math.max(r[1],n)):r[0]}let m=e=>!0===e||"true"===e||1===e,d=e=>m(e.qOn);function h([e,r,a]){let n=Math.max(e,r,a),i=n-Math.min(e,r,a),l=0;return i>1e-6&&(l=(n===e?(r-a)/i%6:n===r?(a-e)/i+2:(e-r)/i+4)*60)<0&&(l+=360),{hue:l,sat:n>1e-6?i/n:0,lum:t.KR*e+t.KG*r+t.KB*a}}function p(e,t,r){let a=Math.min(1,Math.max(0,(r-e)/(t-e)));return a*a*(3-2*a)}let v=e=>e<0?0:e>1?1:e;function g(e){if(0===e.length)return null;let t=[...e].map(e=>(e%360+360)%360).sort((e,t)=>e-t),r=t.length-1,a=t[0]+360-t[t.length-1];for(let e=0;e<t.length-1;e++){let n=t[e+1]-t[e];n>a&&(a=n,r=e)}let n=t[(r+1)%t.length],i=360-a;return{centre:(n+i/2)%360,width:i}}e.s(["FLAG_HUE_CURVES",0,8,"FLAG_KEYED",0,16,"HUE_CURVE_KEYS",0,a,"MAX_WINDOWS",0,4,"PERIODIC_CURVES",0,n,"QUALIFIER_NUMBERS",0,i,"SECONDARY_GROUP_KEYS",0,c,"SECONDARY_PARAMS",0,u,"VIEW_HIGHLIGHT",0,2,"VIEW_KEY",0,o,"VIEW_MATTE",0,1,"VIEW_OFF",0,0,"WINDOWS_KEY",0,l,"band",0,function(e,t,r,a){let n=Math.max(1e-4,a);return(t<=0?1:p(t-n,t,e))*(r>=1?1:1-p(r,r+n,e))},"hueBand",0,function(e,t,r,a){return r>=360?1:1-p(r/2,r/2+Math.max(1e-4,a),Math.abs(((e-t)%360+540)%360-180))},"matteUniforms",0,function(e,t){return[+!!d(e),f(e,"qHue"),f(e,"qHueW"),Math.max(1e-4,f(e,"qHueSoft")),f(e,"qSatLo"),f(e,"qSatHi"),Math.max(1e-4,f(e,"qSatSoft")),+!!m(e.qInvert),f(e,"qLumLo"),f(e,"qLumHi"),Math.max(1e-4,f(e,"qLumSoft")),+!!t,f(e,"qBlackClip"),f(e,"qWhiteClip"),0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]},"qNumber",0,f,"qualifierFromSamples",0,function(e,t,r){if(0===e.length)return{};let a=e.map(h);if("remove"===r)return function(e,t){let r={qOn:!0};var a="qLumLo",n="qLumHi",i=e.map(e=>e.lum);let l=f(t,a),o=f(t,n);for(let e of i)e<l||e>o||(e-l<o-e?l=Math.min(o,e+.02):o=Math.max(l,e-.02));return r[a]=l,r[n]=o,r}(a,t);let n=Math.min(...a.map(e=>e.lum)),i=Math.max(...a.map(e=>e.lum)),l=Math.min(...a.map(e=>e.sat)),o=Math.max(...a.map(e=>e.sat)),s=g(a.filter(e=>e.sat>.04).map(e=>e.hue)),u={qOn:!0,qLumLo:v(n-.04),qLumHi:v(i+.04),qSatLo:v(l-.04),qSatHi:v(o+.04),...s?{qHue:s.centre,qHueW:Math.min(360,s.width+16)}:{qHue:0,qHueW:360}};if("add"===r&&d(t)){let e,r,a=f(t,"qHueW"),n=a>=360||!s?{qHue:f(t,"qHue"),qHueW:a>=360?360:a}:(r=g([(e=f(t,"qHue"))-a/2,e+a/2,s.centre-s.width/2,s.centre+s.width/2].map(e=>(e%360+360)%360)))?{qHue:r.centre,qHueW:Math.min(360,r.width+16)}:{qHue:e,qHueW:a};u={qOn:!0,qLumLo:Math.min(f(t,"qLumLo"),u.qLumLo),qLumHi:Math.max(f(t,"qLumHi"),u.qLumHi),qSatLo:Math.min(f(t,"qSatLo"),u.qSatLo),qSatHi:Math.max(f(t,"qSatHi"),u.qSatHi),...n}}return u},"qualifierOn",0,d,"smoothstep",0,p,"viewOf",0,function(e){let t=Number(e[o]??0);return 1===t||2===t?t:0}])},610426,e=>{"use strict";let t="0,0;1,1",r=e=>e<0?0:e>1?1:e;function a(e){let a="string"==typeof e&&e.trim()?e:t,n=new Map;for(let e of a.split(";")){let[t,a]=e.split(","),i=Number.parseFloat(t),l=Number.parseFloat(a);Number.isFinite(i)&&Number.isFinite(l)&&n.set(Math.round(1e4*r(i))/1e4,r(l))}let i=[...n.entries()].sort((e,t)=>e[0]-t[0]).slice(0,16);return i.length>0?i:[[0,0],[1,1]]}let n=e=>e<0?-1:1;e.s(["IDENTITY_CURVE",0,t,"MAX_CURVE_POINTS",0,16,"addPoint",0,function(e,t){if(e.length>=16)return null;let a=Math.round(1e4*r(t[0]))/1e4;return e.some(([e])=>.01>Math.abs(e-a))?null:[...e,[a,r(t[1])]].sort((e,t)=>e[0]-t[0])},"formatPoints",0,function(e){return[...e].sort((e,t)=>e[0]-t[0]).map(([e,t])=>`${+r(e).toFixed(4)},${+r(t).toFixed(4)}`).join(";")},"isIdentityCurve",0,function(e){var t;return!((t=a(e)).length<2)&&t.every(([e,t])=>1e-6>Math.abs(e-t))&&t[0][0]<=1e-6&&t[t.length-1][0]>=1-1e-6},"monotoneCurve",0,function(e){let t=[...e].sort((e,t)=>e[0]-t[0]),a=t.length;if(0===a)return e=>r(e);if(1===a){let e=t[0][1];return()=>e}let i=t.map(e=>e[0]),l=t.map(e=>e[1]),o=Array(a).fill(0);if(2===a){let e=(l[1]-l[0])/(i[1]-i[0]||1e-12);o[0]=e,o[1]=e}else{var s,u,c,f,m,d;for(let e=1;e<a-1;e++)o[e]=function(e,t,r,a,i,l){let o=r-e,s=i-r,u=(a-t)/(o||1e-12),c=(l-a)/(s||1e-12),f=(u*s+c*o)/(o+s);return(n(u)+n(c))*Math.min(Math.abs(u),Math.abs(c),.5*Math.abs(f))||0}(i[e-1],l[e-1],i[e],l[e],i[e+1],l[e+1]);o[0]=(s=i[1]-i[0],u=l[1]-l[0],c=o[1],s?(3*u/s-c)/2:c),o[a-1]=(f=i[a-1]-i[a-2],m=l[a-1]-l[a-2],d=o[a-2],f?(3*m/f-d)/2:d)}return e=>{if(e<=i[0])return r(l[0]);if(e>=i[a-1])return r(l[a-1]);let t=0;for(;t<a-2&&e>i[t+1];)t++;let n=i[t+1]-i[t];if(n<=0)return r(l[t+1]);let s=(e-i[t])/n,u=s*s,c=u*s;return r(l[t]*(2*c-3*u+1)+n*o[t]*(c-2*u+s)+l[t+1]*(-2*c+3*u)+n*o[t+1]*(c-u))}},"parsePoints",0,a])},82313,e=>{"use strict";var t=e.i(610426),r=e.i(811511);let a=e=>e<0?0:e>1?1:e;function n(e){if("string"!=typeof e||!e.trim())return[];let r=new Map;for(let t of e.split(";")){let[e,n]=t.split(","),i=Number.parseFloat(e),l=Number.parseFloat(n);Number.isFinite(i)&&Number.isFinite(l)&&r.set(Math.round(1e4*a(i))/1e4,a(l))}return[...r.entries()].sort((e,t)=>e[0]-t[0]).slice(0,t.MAX_CURVE_POINTS)}function i(e,a){if(0===a.length)return()=>.5;if(!r.PERIODIC_CURVES.has(e))return 1===a.length?()=>a[0][1]:(0,t.monotoneCurve)(a);let n=a.filter(([e])=>e<1-1e-9),i=n.length>0?n:[[0,a[0][1]]];if(1===i.length)return()=>i[0][1];let l=[...i.map(([e,t])=>[e-1,t]),...i,...i.map(([e,t])=>[e+1,t])],o=(0,t.monotoneCurve)(l);return e=>o((e%1+1)%1)}e.s(["NEUTRAL_SNAP",0,1e-4,"deltaCurve",0,i,"formatDeltaPoints",0,e=>0===e.length?"":(0,t.formatPoints)(e),"hueRowCurve",0,function(e,t){return i(r.HUE_CURVE_KEYS[e],n(t))},"isFlatCurve",0,function(e){return n(e).every(([,e])=>1e-6>Math.abs(e-.5))},"parseDeltaPoints",0,n,"pointsAroundHue",0,function(e,n,l,o=.07){let s=i(n,e),u=e=>r.PERIODIC_CURVES.has(n)?(e%1+1)%1:a(e),c=[u(l-o),u(l),u(l+o)].map(e=>[Math.round(1e4*e)/1e4,s(e)]),f=[...e];for(let e of c){if(f.length>=t.MAX_CURVE_POINTS)break;f.some(([t])=>.01>Math.abs(t-e[0]))||f.push(e)}return f.sort((e,t)=>e[0]-t[0])}])},198697,e=>{"use strict";var t=e.i(724978),r=e.i(963144),a=e.i(610426),n=e.i(82313),i=e.i(811511);let l=["curveM","curveR","curveG","curveB"],o="grade:curves:";function s(e){return l.every(t=>(0,a.isIdentityCurve)(e[t]))}let u=new Map,c=new Map;function f(e){return i.HUE_CURVE_KEYS.every(t=>(0,n.isFlatCurve)(e[t]))}function m(e){if(s(e)&&f(e))return null;let r=[...l.map(t=>"string"==typeof e[t]&&e[t].trim()?e[t]:a.IDENTITY_CURVE),...i.HUE_CURVE_KEYS.map(t=>"string"==typeof e[t]?e[t]:"")],n=`${o}${(0,t.hashString)(r.join("|"))}`;return u.has(n)||u.set(n,r),n}function d(e){if(!e.startsWith(o))return null;let t=c.get(e);if(!t){let r=u.get(e);if(!r)return null;t=function(e){let t=new Uint8ClampedArray(16384);for(let r=0;r<16;r++){let o=r-l.length,s=o>=0&&o<i.HUE_CURVE_KEYS.length?(0,n.hueRowCurve)(o,e[r]):(0,a.monotoneCurve)((0,a.parsePoints)(e[r]??a.IDENTITY_CURVE));for(let e=0;e<256;e++){let[a,n]=function(e){let t=Math.round(65535*Math.min(1,Math.max(0,e)));return[t>>8,255&t]}(s(e/255)),i=(256*r+e)*4;t[i]=a,t[i+1]=n,t[i+2]=0,t[i+3]=255}}return t}(r),c.set(e,t)}return{width:256,height:16,pixels:t}}function h(e,t){let r=new Float32Array(256);for(let a=0;a<256;a++){let n=(256*t+a)*4;r[a]=(256*e[n]+e[n+1])/65535}return r}(0,r.onMemoryPressure)(()=>{u.clear(),c.clear()}),e.s(["CURVE_KEYS",0,l,"STRIP_WIDTH",0,256,"curveTables",0,function(e){if(s(e))return null;let t=m(e);if(!t)return null;let r=d(t);return r?[0,1,2,3].map(e=>h(r.pixels,e)):null},"curvesNeutral",0,s,"curvesStrip",0,d,"curvesTextureId",0,m,"hueCurveTables",0,function(e){if(f(e))return null;let t=m(e);if(!t)return null;let r=d(t);return r?i.HUE_CURVE_KEYS.map((e,t)=>h(r.pixels,l.length+t)):null},"hueCurvesNeutral",0,f,"sampleRow",0,function(e,t){let r=255*Math.min(1,Math.max(0,t)),a=Math.floor(r),n=Math.min(a+1,255);return e[a]+(e[n]-e[a])*(r-a)}])},584308,137091,e=>{"use strict";e.s(["CHANNELS",()=>m,"FLAG_CURVES",()=>b,"FLAG_HUE",()=>w,"FLAG_LUT",()=>x,"NODE_NUMBERS",()=>p,"NODE_NUMBER_DEFAULTS",()=>v,"WHEEL_IDS",()=>f,"WHEEL_SPEC",()=>h,"gradeColor",()=>T,"gradeUniforms",()=>A,"linearToOklab",()=>E,"nodeNumber",()=>g,"oklabToLinear",()=>_,"primaryNumbers",()=>y,"puckToRgb",()=>C,"rgbToPuck",()=>I,"wheelParam",()=>d],584308);var t=e.i(502801);e.s(["CHROMA_FULL",()=>n,"applyHueCurves",()=>u,"oklchOf",()=>l,"rgbOfOklch",()=>o],137091);var r=e.i(811511),a=e.i(82313);let n=.32,i=(e,t)=>Math.sign(e)*Math.abs(e)**t;function l(e){let[t,r,a]=E(e.map(e=>i(e,2.2))),n=Math.atan2(a,r)/(2*Math.PI);return{L:t,C:Math.hypot(r,a),h:n<0?n+1:n}}function o(e,t,r){return _([e,t*Math.cos(2*r*Math.PI),t*Math.sin(2*r*Math.PI)]).map(e=>Math.min(1,Math.max(0,i(e,1/2.2))))}let s=e=>Math.abs(e-.5)<a.NEUTRAL_SNAP?.5:e;function u(e,t,a){let[l,o,u]=E(e.map(e=>i(e,2.2))),c=Math.hypot(o,u),f=Math.atan2(u,o)/(2*Math.PI),m=f<0?f+1:f,d=(0,r.smoothstep)(0,.04,c),h=s(a(t[0],m)),p=s(a(t[1],m)),v=s(a(t[2],m)),g=s(a(t[3],l)),y=s(a(t[4],Math.min(1,Math.max(0,c/n)))),b=(m+(h-.5))*2*Math.PI,x=c*(1+(2*p-1)*d)*(2*g)*(2*y);return _([l*(1+(v-.5)*d),x*Math.cos(b),x*Math.sin(b)]).map(e=>i(e,1/2.2))}var c=e.i(198697);let f=["lift","gamma","gain","offset"],m=["R","G","B","M"],d=(e,t)=>`${e}${t}`,h={lift:{neutral:0,min:-1,max:1,step:.001,amount:.08},gamma:{neutral:1,min:.1,max:4,step:.001,amount:.12},gain:{neutral:1,min:0,max:4,step:.001,amount:.2},offset:{neutral:0,min:-1,max:1,step:.001,amount:.08}},p={contrast:[1,0,2,.01],pivot:[.435,0,1,.001],saturation:[1,0,2,.01],hue:[0,-180,180,1],temperature:[0,-100,100,1],tint:[0,-100,100,1],vibrance:[0,-100,100,1],shadows:[0,-100,100,1],highlights:[0,-100,100,1],mix:[100,0,100,1],lutMix:[100,0,100,1]},v={...Object.fromEntries(f.flatMap(e=>m.map(t=>[d(e,t),h[e].neutral]))),...Object.fromEntries(Object.entries(p).map(([e,t])=>[e,t[0]]))};function g(e,t){let r=v[t]??0,a=e[t],n="number"==typeof a?a:Number.parseFloat(String(a??""));return Number.isFinite(n)?n:r}function y(e){let t=g(e,"temperature")/100,r=[1+.3*t,1-.25*(g(e,"tint")/100),1-.3*t].map(e=>Math.max(0,e)**(1/2.2)),a=(t,r)=>g(e,d(t,m[r]));return{wb:r,offset:[0,1,2].map(t=>a("offset",t)+g(e,"offsetM")+a("lift",t)+g(e,"liftM")),slope:[0,1,2].map(t=>{let r=a("gain",t)*g(e,"gainM");return 1/Math.max(1/(0===r?1:r)+(a("lift",t)+g(e,"liftM"))-0,.05)}),gamma:[0,1,2].map(t=>1/Math.max(.01,a("gamma",t)*g(e,"gammaM")))}}let b=1,x=2,w=4,M=e=>t.KR*e[0]+t.KG*e[1]+t.KB*e[2],k=e=>e<0?0:e>1?1:e,P=(e,t,r)=>e+(t-e)*r,S=(e,t)=>Math.sign(e)*Math.abs(e)**t;function E([e,t,r]){let a=Math.cbrt(.4122214708*e+.5363325363*t+.0514459929*r),n=Math.cbrt(.2119034982*e+.6806995451*t+.1073969566*r),i=Math.cbrt(.0883024619*e+.2817188376*t+.6299787005*r);return[.2104542553*a+.793617785*n-.0040720468*i,1.9779984951*a-2.428592205*n+.4505937099*i,.0259040371*a+.7827717662*n-.808675766*i]}function _([e,t,r]){let a=(e+.3963377774*t+.2158037573*r)**3,n=(e-.1055613458*t-.0638541728*r)**3,i=(e-.0894841775*t-1.291485548*r)**3;return[4.0767416621*a-3.3077115913*n+.2309699292*i,-1.2684380046*a+2.6097574011*n-.3413193965*i,-.0041960863*a-.7034186147*n+1.707614701*i]}function A(e,{curves:t,lut:r,lutSize:a}){let{wb:n,offset:i,slope:l,gamma:o}=y(e),s=g(e,"hue")*Math.PI/180,u=(t?b:0)|(r?x:0)|(Math.abs(s)>1e-6?w:0);return[...n,g(e,"contrast"),...i,g(e,"pivot"),...l,g(e,"saturation"),...o,s,g(e,"vibrance")/100,g(e,"shadows")/100,g(e,"highlights")/100,g(e,"mix")/100,g(e,"lutMix")/100,a,u,0,0,0,0,0,0,0,0,0]}function T(e,t,r=null){let{wb:a,offset:n,slope:i,gamma:l}=y(t),o=[e[0]*a[0],e[1]*a[1],e[2]*a[2]];o=(o=(o=o.map((e,t)=>e+n[t])).map((e,t)=>(e-0)*i[t]+0)).map((e,t)=>Math.sign(e-0)*(Math.abs(e-0)/1)**l[t]*1+0);let s=g(t,"contrast"),f=g(t,"pivot"),m=M((o=o.map(e=>(e-f)*s+f)).map(k)),d=g(t,"shadows")/100,h=g(t,"highlights")/100;o=o.map(e=>e+.35*d*(1-m)*(1-m)+.35*h*m*m);let p=(0,c.curveTables)(t);p&&(o=o.map(e=>(0,c.sampleRow)(p[0],e)),o=[(0,c.sampleRow)(p[1],o[0]),(0,c.sampleRow)(p[2],o[1]),(0,c.sampleRow)(p[3],o[2])]);let v=g(t,"hue")*Math.PI/180;Math.abs(v)>1e-6&&(o=function(e,t){let[r,a,n]=E(e.map(e=>S(e,2.2))),i=Math.cos(t),l=Math.sin(t);return _([r,a*i-n*l,a*l+n*i]).map(e=>S(e,1/2.2))}(o,v));let b=(0,c.hueCurveTables)(t);b&&(o=u(o,b,c.sampleRow));let x=g(t,"saturation"),w=M(o);o=o.map(e=>w+x*(e-w));let A=g(t,"vibrance")/100;w=M(o);let C=k(Math.max(...o)-Math.min(...o));if(o=o.map(e=>P(w,e,1+A*(1-C))),r){let e=function(e,t){let r,a=e.size-1,n=t.map(e=>k(e)*a),i=n.map(e=>Math.min(Math.floor(e),a-1)),[l,o,s]=n.map((e,t)=>e-i[t]),[u,c,f]=i,m=(t,r,a)=>{var n,i,l;let o,s;return n=u+t,i=c+r,l=f+a,s=(i*(o=e.size)*o+l*o+n)*4,[e.pixels[s]/255,e.pixels[s+1]/255,e.pixels[s+2]/255]},d=m(0,0,0),h=m(1,1,1);r=l>o?o>s?[[1-l,d],[l-o,m(1,0,0)],[o-s,m(1,1,0)],[s,h]]:l>s?[[1-l,d],[l-s,m(1,0,0)],[s-o,m(1,0,1)],[o,h]]:[[1-s,d],[s-l,m(0,0,1)],[l-o,m(1,0,1)],[o,h]]:s>o?[[1-s,d],[s-o,m(0,0,1)],[o-l,m(0,1,1)],[l,h]]:s>l?[[1-o,d],[o-s,m(0,1,0)],[s-l,m(0,1,1)],[l,h]]:[[1-o,d],[o-l,m(0,1,0)],[l-s,m(1,1,0)],[s,h]];let p=[0,0,0];for(let[e,t]of r)for(let r=0;r<3;r++)p[r]+=e*t[r];return p}(r,o),a=g(t,"lutMix")/100;o=o.map((t,r)=>P(k(t),e[r],a))}o=o.map(k);let I=g(t,"mix")/100;return[P(e[0],o[0],I),P(e[1],o[1],I),P(e[2],o[2],I)]}function C(e,r,a){let n=e*a*t.CB_DIV,i=r*a*t.CR_DIV,l=-(t.KR*i+t.KB*n)/t.KG;return[i,l,n]}function I(e,r){let a=M(e);return[(e[2]-a)/t.CB_DIV/r,(e[0]-a)/t.CR_DIV/r]}},299309,e=>{"use strict";let t=new WeakMap,r=new WeakMap;e.s(["IncompleteRenderError",0,class extends Error{issues;constructor(e,t=[]){super(e),this.name="IncompleteRenderError",this.issues=t}},"attachPassGroupOwner",0,function(e,r){0!==e.length&&t.set(e,r)},"getFrameShaderOwner",0,function(e,t){return r.get(e)?.get(t)},"getPassGroupOwner",0,function(e){return t.get(e)},"setFrameShaderOwners",0,function(e,t){0!==t.size&&r.set(e,t)}])},145318,e=>{"use strict";function t(e,t){let r=t.visitLayerPassGroups(e.effectPassGroups,e,"preMask");if(r&&(e.effectPassGroups=r),e.afterMaskPassGroups&&e.afterMaskPassGroups.length>0){let r=t.visitLayerPassGroups(e.afterMaskPassGroups,e,"postMask");r&&(e.afterMaskPassGroups=r)}}e.s(["visitFrameItems",0,function e(r,a){for(let n of r){if("layer"===n.type){t(n,a);continue}if("transition"===n.type){n.from&&t(n.from,a),n.to&&t(n.to,a);let e=a.visitScenePassGroups(n.effectPassGroups,n);e&&(n.effectPassGroups=e);continue}if("sceneTransition"===n.type){e(n.from,a),e(n.to,a);let t=a.visitScenePassGroups(n.effectPassGroups,n);t&&(n.effectPassGroups=t);continue}let r=a.visitScenePassGroups(n.effectPassGroups,n);r&&(n.effectPassGroups=r)}}])},660342,e=>{"use strict";var t=e.i(724978),r=e.i(299309),a=e.i(145318);let n=[],i=new WeakMap;e.s(["collectAuxTextures",0,function({items:e,textures:l,canvas:o={width:0,height:0}}){let s=[],u=new Set,c=(e,a)=>{let o=!1,c=e.map(e=>{let c=!1,f=e.map(e=>{let r=null;if((e.textures??[]).forEach((o,c)=>{if(null==o||o.length>0&&l.has(o))return;let f=o.length>0?function(e,r){let a=(0,t.getLutStrip)(e);if(!a&&r&&e.startsWith("lut:custom:")){let n=(0,t.getAttachedCustomLutPayload)(r,e);n&&(a=(0,t.rehydrateLutStrip)(e,n))}if(!a)return null;let n=i.get(a);if(n)return n;let l={kind:"rendered",id:e,contentHash:e,width:a.width,height:a.height,draw:e=>e.putImageData(new ImageData(a.pixels,a.width,a.height),0,0)};return i.set(a,l),l}(o,e)??function(e,t){for(let r of n){let a=r(e,t);if(a)return a}return null}(o,a):null;if(!f){let t=`${e.shader}\0${o}\0${a.owner}`;u.has(t)||(u.add(t),s.push({shader:e.shader,textureId:o,owner:a.owner}));return}l.has(f.id)||l.set(f.id,f),f.id!==o&&((r??=[...e.textures??[]])[c]=f.id)}),!r)return e;c=!0;let o={...e,textures:r};return(0,t.copyAttachedCustomLutPayloads)(e,o),o});if(!c)return e;o=!0;let m=(0,r.getPassGroupOwner)(e);return m&&(0,r.attachPassGroupOwner)(f,m),f});return o?c:e},f={quad:null,canvas:o,owner:"canvas"};return(0,a.visitFrameItems)(e,{visitLayerPassGroups:(e,t)=>c(e,{quad:t.transform,canvas:o,owner:t.textureId,maskSource:t.maskSource}),visitScenePassGroups:e=>c(e,f)}),s},"registerAuxTextureProvider",0,function(e){n.includes(e)||n.push(e)}])},840592,e=>{"use strict";var t=e.i(660342),r=e.i(963144),a=e.i(811511),n=e.i(609764);let i=null;e.A(357383).then(e=>{i=e.masksRegistry});let l=[{type:"ellipse",label:"Circle"},{type:"rectangle",label:"Rectangle"},{type:"split",label:"Gradient"},{type:"freeform",label:"Pen"}],o=new Set(l.map(e=>e.type)),s="grade:win:";function u(e){let t=e[a.WINDOWS_KEY];if("string"!=typeof t||!t.trim())return[];try{let e=JSON.parse(t);if(!Array.isArray(e))return[];return e.filter(e=>!!e&&"object"==typeof e&&"string"==typeof e.id&&o.has(e.type)&&!!e.params&&"object"==typeof e.params).slice(0,a.MAX_WINDOWS)}catch{return[]}}function c(e){let t=0x811c9dc5;for(let r=0;r<e.length;r++)t^=e.charCodeAt(r),t=Math.imul(t,0x1000193);return(t>>>0).toString(36)}let f=new Map,m=new WeakMap;function d(e,t){let r=Math.max(1,Math.round(e)),a=Math.max(1,Math.round(t)),n="u">typeof OffscreenCanvas?new OffscreenCanvas(r,a):Object.assign(document.createElement("canvas"),{width:r,height:a}),i=n.getContext("2d");return i?{canvas:n,ctx:i}:null}(0,r.onMemoryPressure)(()=>f.clear());let h=new WeakMap;(0,t.registerAuxTextureProvider)(function(e,t){if(!e.startsWith(s))return null;let r=f.get(e);if(!r)return null;let{list:a,track:l}=r,o=l?(0,n.trackedMaskPose)(l,t.maskSource):null,{width:u,height:c}=t.canvas,m=t.quad??{centerX:u/2,centerY:c/2,width:u,height:c,rotationDegrees:0,flipX:!1,flipY:!1};return{kind:"rendered",id:`${e}@${t.owner}`,contentHash:`${e}:${m.centerX}:${m.centerY}:${m.width}:${m.height}:${m.rotationDegrees}:${+!!m.flipX}:${+!!m.flipY}:${u}x${c}:${i?"drawn":"empty"}:${o?JSON.stringify(o):"static"}`,width:u,height:c,draw:e=>{a.length&&function(e,t,r,a,n){if(e.fillStyle="#000",e.fillRect(0,0,a,n),i)for(let s of t){var l,o;let t=d(r.width,r.height),u=d(a,n);if(!t||!u)continue;let{body:c}=i.get(s.type).renderer,f=Math.round(r.width),m=Math.round(r.height),h=s.params;t.ctx.fillStyle="white","fillPath"===c.kind?t.ctx.fill(c.buildPath({resolvedParams:h,width:r.width,height:r.height})):"drawOpaque"===c.kind?c.drawOpaque({resolvedParams:h,ctx:t.ctx,width:f,height:m}):c.drawWithFeather({resolvedParams:h,ctx:t.ctx,width:f,height:m,feather:s.params.feather}),u.ctx.fillStyle="#000",u.ctx.fillRect(0,0,a,n);let p="drawWithFeather"===c.kind?0:s.params.feather/2;p>0&&(u.ctx.filter=`blur(${p}px)`),l=u.ctx,o=t.canvas,l.save(),(0!==r.rotationDegrees||r.flipX||r.flipY)&&(l.translate(r.centerX,r.centerY),l.rotate(r.rotationDegrees*Math.PI/180),l.scale(r.flipX?-1:1,r.flipY?-1:1),l.translate(-r.centerX,-r.centerY)),l.drawImage(o,r.centerX-r.width/2,r.centerY-r.height/2,r.width,r.height),l.restore(),u.ctx.filter="none",s.params.inverted&&(u.ctx.globalCompositeOperation="difference",u.ctx.fillStyle="#fff",u.ctx.fillRect(0,0,a,n),u.ctx.globalCompositeOperation="source-over"),e.save(),e.globalCompositeOperation="lighten",e.drawImage(u.canvas,0,0),e.restore()}}(e,a,m,u,c),o?function(e,t,r,a,n,i){let l=i?h.get(e):void 0;if(i&&(!l||l.canvas.width!==a||l.canvas.height!==n)){if(!(l=d(a,n)??void 0))return;h.set(e,l)}let o=l?.ctx??e;o.fillStyle="#000",o.fillRect(0,0,a,n),o.save(),o.translate(t.centerX,t.centerY),o.rotate(t.rotationDegrees*Math.PI/180),o.scale(t.width*(t.flipX?-1:1),t.height*(t.flipY?-1:1)),o.translate(-.5,-.5),o.transform(r.u.x,r.u.y,r.v.x,r.v.y,r.at.x,r.at.y);let s=o.createRadialGradient(0,0,.78,0,0,1);s.addColorStop(0,"#fff"),s.addColorStop(1,"#000"),o.fillStyle=s,o.fillRect(-1,-1,2,2),o.restore(),l&&(e.save(),e.globalCompositeOperation="multiply",e.drawImage(l.canvas,0,0),e.restore())}(e,m,o,u,c,a.length>0):a.length||(e.fillStyle="#fff",e.fillRect(0,0,u,c))}}}),e.s(["WINDOW_KINDS",0,l,"formatWindows",0,e=>0===e.length?"":JSON.stringify(e.slice(0,a.MAX_WINDOWS)),"parseWindows",0,u,"windowsTextureId",0,function(e){let t=u(e).filter(e=>!e.off&&("freeform"!==e.type||e.params.closed&&e.params.path.length>=3)),r=(0,a.qualifierOn)(e)?(0,n.colorMaskTrack)(e):null;if(0===t.length&&!r)return null;r&&!m.has(r)&&m.set(r,c(String(e[n.COLOR_MASK_TRACK_KEY])));let i=`${s}${c(JSON.stringify(t.map(({off:e,...t})=>t)))}${r?`:${m.get(r)}`:""}`;return f.has(i)||(f.size>=256&&f.delete(f.keys().next().value),f.set(i,{list:t,track:r})),i}])},943922,e=>{"use strict";var t=e.i(584308),r=e.i(198697),a=e.i(811511),n=e.i(137091),i=e.i(840592),l=e.i(971110),o=e.i(610426),s=e.i(724978),u=e.i(68207),c=e.i(901364),f=e.i(660342),m=e.i(419549);let d="studio.grade",h=`
fn curve_at(x: f32, row: i32) -> f32 {
    let pos = clamp(x, 0.0, 1.0) * ${r.STRIP_WIDTH-1}.0;
    let i0 = i32(floor(pos));
    let i1 = min(i0 + 1, ${r.STRIP_WIDTH-1});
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
    let keyed = (flags & ${a.FLAG_KEYED}u) != 0u;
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
    if ((flags & ${a.FLAG_HUE_CURVES}u) != 0u) {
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
}`}];for(let e of v)(0,c.defineShaderSource)(e);(0,f.registerAuxTextureProvider)(e=>{let t=(0,r.curvesStrip)(e);return t?{kind:"rendered",id:e,contentHash:e,width:t.width,height:t.height,draw:e=>e.putImageData(new ImageData(t.pixels,t.width,t.height),0,0)}:null});let g=[{value:"none",label:"None"},...s.LOOKS.map(e=>({value:e.id,label:e.name})),{value:"custom",label:"Imported LUT"}];function y(e){let t="string"==typeof e.lut?e.lut:"none";return"none"===t?null:"custom"===t?"string"==typeof e.lutData&&e.lutData?(0,s.customLutTextureId)(e.lutData):null:(0,s.lookTextureId)(t)}let b={contrast:"Contrast",pivot:"Pivot",saturation:"Saturation",hue:"Hue",temperature:"Temperature",tint:"Tint",vibrance:"Vibrance",shadows:"Shadows",highlights:"Highlights",mix:"Mix",lutMix:"LUT strength"},x=[...t.WHEEL_IDS.flatMap(e=>t.CHANNELS.map(r=>(0,m.numberParam)((0,t.wheelParam)(e,r),`${e} ${r}`,t.WHEEL_SPEC[e].neutral,t.WHEEL_SPEC[e].min,t.WHEEL_SPEC[e].max,t.WHEEL_SPEC[e].step))),...Object.entries(t.NODE_NUMBERS).map(([e,[t,r,a,n]])=>(0,m.numberParam)(e,b[e]??e,t,r,a,n)),...r.CURVE_KEYS.map(e=>({key:e,label:e,type:"text",default:o.IDENTITY_CURVE})),{key:"lut",label:"LUTs",type:"select",default:"none",options:g},...a.SECONDARY_PARAMS],w={primaries:[...t.WHEEL_IDS.flatMap(e=>t.CHANNELS.map(r=>(0,t.wheelParam)(e,r))),...Object.keys(t.NODE_NUMBERS).filter(e=>"lutMix"!==e)],curves:[...r.CURVE_KEYS],lut:["lut","lutData","lutName","lutMix"],...a.SECONDARY_GROUP_KEYS},M=Object.fromEntries(x.map(e=>[e.key,e.default])),k=["primaries","curves","hueCurves","lut"];function P(e,n){return"curves"===e?(0,r.curvesNeutral)(n):"hueCurves"===e?(0,r.hueCurvesNeutral)(n):"qualifier"===e?!(0,a.qualifierOn)(n):"windows"===e?0===(0,i.parseWindows)(n).length:"lut"===e?null===y(n):w.primaries.every(e=>1e-6>Math.abs((0,t.nodeNumber)(n,e)-t.NODE_NUMBER_DEFAULTS[e]))}e.s(["GRADE_EFFECT_TYPE",0,d,"GRADE_GROUP_KEYS",0,w,"gradeEffect",0,{type:d,name:"Grade node",keywords:["grade","grading","lift","gamma","gain","offset","curves","цветокоррекция"],category:"Color",hidden:!0,params:x,shaders:v,validateResources:function(e){if(0>=(0,t.nodeNumber)(e,"mix")||"custom"!==("string"==typeof e.lut?e.lut:"none"))return[];let r="string"==typeof e.lutName&&e.lutName.trim()?` \xab${e.lutName.trim()}\xbb`:"";return"string"!=typeof e.lutData||0===e.lutData.trim().length?[{resource:"custom-lut",reason:"missing-lut-data",message:`Custom LUT${r} in Grade is missing its LUT data. Re-import the .cube file or set LUT to None.`}]:null===(0,s.customLutTextureId)(e.lutData)?[{resource:"custom-lut",reason:"corrupt-lut-data",message:`Custom LUT${r} in Grade has damaged or invalid LUT data. Re-import the .cube file or set LUT to None.`}]:[]},renderer:{passes:[],buildPasses:function(e){let n=e.effectParams,o=(0,i.windowsTextureId)(n),c=(0,a.qualifierOn)(n)||null!==o,f=c?(0,a.viewOf)(n):a.VIEW_OFF;if((0>=(0,t.nodeNumber)(n,"mix")||k.every(e=>P(e,n)))&&f===a.VIEW_OFF)return[];let m=(0,r.curvesTextureId)(n),h=y(n),v=h?[m??null,h]:m?[m]:[],g={u_time:e.time?.time??0,u_progress:e.time?.progress??0,u_frame:e.time?.frame??0},b=(0,t.gradeUniforms)(n,{curves:!(0,r.curvesNeutral)(n),lut:null!==h,lutSize:u.LUT_SIZE});b[22]=b[22]|((0,r.hueCurvesNeutral)(n)?0:a.FLAG_HUE_CURVES)|(c?a.FLAG_KEYED:0),b[23]=f;let x={shader:d,uniforms:{...g,u_params:b},...v.length>0?{textures:v}:{}};if(h&&"custom"===n.lut&&"string"==typeof n.lutData&&n.lutData.length>0&&(0,s.attachCustomLutPayload)(x,h,n.lutData),!c)return[x];let w={shader:p,uniforms:{...g,u_params:(0,a.matteUniforms)(n,null!==o)},...o?{textures:[o]}:{}},M=(0,a.qNumber)(n,"qBlur")/1e3*e.height;return[w,...(0,l.buildGaussianBlurPasses)({sigmaX:M,sigmaY:M}),x]}}},"gradeLutTextureId",0,y,"isGradeGroupNeutral",0,P,"resetGrade",0,function(e){return{...M,..."string"==typeof e.label?{label:e.label}:{}}}])},369284,e=>{"use strict";var t=e.i(419549);let r=`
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
`,a=e=>`${r}${e}`,n="Film",i="Graphic",l="Distort",o="Camera",s="Color",u="Style",c=[(0,t.defineShaderEffect)({type:"kadr.effect.blackWhite",name:"Black & White",keywords:["mono","bw","grayscale","чб"],category:s,params:[(0,t.numberParam)("red","Red",.3,-1,2,.01),(0,t.numberParam)("green","Green",.59,-1,2,.01),(0,t.numberParam)("blue","Blue",.11,-1,2,.01),(0,t.numberParam)("contrast","Contrast",1,.5,2,.01),(0,t.numberParam)("toneAmount","Tone",0,0,1,.01),{key:"toneColor",label:"Tone color",type:"color",default:"#dbb885"}],wgsl:a(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    var y = dot(c.rgb, P0().xyz);
    y = clamp((y - 0.5) * P0().w + 0.5, 0.0, 1.0);
    let tone = P1().yzw / max(luma(P1().yzw), 0.001) * y;
    return vec4f(clamp(mix(vec3f(y), tone, P1().x), vec3f(0.0), vec3f(1.0)), c.a);
}`),pack:({p:e})=>[(0,t.num)(e,"red",.3),(0,t.num)(e,"green",.59),(0,t.num)(e,"blue",.11),(0,t.num)(e,"contrast",1),(0,t.num)(e,"toneAmount",0),...(0,t.rgb)(e,"toneColor",[.86,.72,.52])]}),(0,t.defineShaderEffect)({type:"kadr.effect.duotone",name:"Duotone",keywords:["duotone","two tone","gradient map"],category:i,params:[{key:"shadows",label:"Shadows",type:"color",default:"#1f0d59"},{key:"highlights",label:"Highlights",type:"color",default:"#ff8c59"}],wgsl:a(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    return vec4f(mix(P0().xyz, P1().xyz, luma(c.rgb)), c.a);
}`),pack:({p:e})=>[...(0,t.rgb)(e,"shadows",[.12,.05,.35]),0,...(0,t.rgb)(e,"highlights",[1,.55,.35])]}),(0,t.defineShaderEffect)({type:"kadr.effect.posterize",name:"Posterize",keywords:["posterize","levels","pop art"],category:i,params:[(0,t.numberParam)("levels","Levels",6,2,30,1)],wgsl:a(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let l = max(P0().x, 2.0);
    return vec4f(floor(c.rgb * l + 0.5) / l, c.a);
}`),pack:({p:e})=>[(0,t.num)(e,"levels",6)]}),(0,t.defineShaderEffect)({type:"kadr.effect.halftone",name:"Halftone",keywords:["halftone","dots","print","cmyk"],category:i,params:[(0,t.numberParam)("size","Dot size, px",8,2,40,.5),{key:"cmyk",label:"CMYK colour",type:"boolean",default:!0}],wgsl:a(`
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
}`),pack:({p:e})=>[(0,t.num)(e,"size",8),(0,t.bool)(e,"cmyk")||void 0===e.cmyk?1:0]}),(0,t.defineShaderEffect)({type:"kadr.effect.comic",name:"Comic",keywords:["comic","cartoon","ink"],category:i,params:[(0,t.numberParam)("ink","Ink",1,0,2,.05)],wgsl:a(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let e = sobel(uv, texel() * 1.5 * PX());
    let ink = 1.0 - smoothstep(0.15, 0.45, e * P0().x);
    let y = luma(c.rgb);
    let sat = mix(vec3f(y), c.rgb, 1.5);
    let poster = floor(clamp(sat, vec3f(0.0), vec3f(1.0)) * 4.0 + 0.5) / 4.0;
    return vec4f(poster * ink, c.a);
}`),pack:({p:e})=>[(0,t.num)(e,"ink",1)]}),(0,t.defineShaderEffect)({type:"kadr.effect.neon",name:"Neon Edges",keywords:["neon","edges","glow","outline"],category:i,params:[{key:"color",label:"Color",type:"color",default:"#33e6ff"},(0,t.numberParam)("glow","Glow",.8,0,2,.05),(0,t.numberParam)("darken","Darken",.7,0,1,.05)],wgsl:a(`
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
}`),pack:({p:e})=>[...(0,t.rgb)(e,"color",[.2,.9,1]),0,(0,t.num)(e,"glow",.8),(0,t.num)(e,"darken",.7)]}),(0,t.defineShaderEffect)({type:"kadr.effect.filmLook",name:"Film Look",keywords:["film","halation","cinematic","kodak"],category:n,params:[(0,t.numberParam)("halation","Halation",.5,0,1,.01),(0,t.numberParam)("grain","Grain",.35,0,1,.01)],wgsl:a(`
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
}`),pack:({p:e})=>[(0,t.num)(e,"halation",.5),(0,t.num)(e,"grain",.35)]}),(0,t.defineShaderEffect)({type:"kadr.effect.oldFilm",name:"Old Film",keywords:["old film","sepia","scratches","vintage"],category:n,params:[(0,t.numberParam)("age","Age",.7,0,1,.01)],wgsl:a(`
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
}`),pack:({p:e})=>[(0,t.num)(e,"age",.7)]}),(0,t.defineShaderEffect)({type:"kadr.effect.letterbox",name:"Cinematic Bars",keywords:["letterbox","bars","cinema","2.39"],category:n,params:[{key:"ratio",label:"Ratio",type:"select",default:"2.39",options:[{value:"2.39",label:"2.39:1"},{value:"2.0",label:"2:1"},{value:"1.85",label:"1.85:1"},{value:"1.33",label:"4:3"}]}],wgsl:a(`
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
}`),pack:({p:e})=>[Number.parseFloat(String(e.ratio??"2.39"))||2.39]}),(0,t.defineShaderEffect)({type:"kadr.effect.kaleidoscope",name:"Kaleidoscope",keywords:["kaleidoscope","mirror","psychedelic"],category:l,params:[(0,t.numberParam)("count","Segments",6,2,24,1),(0,t.numberParam)("angle","Angle, °",0,0,360,1)],wgsl:a(`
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
}`),pack:({p:e})=>[(0,t.num)(e,"count",6),(0,t.num)(e,"angle",0)*Math.PI/180]}),(0,t.defineShaderEffect)({type:"kadr.effect.mirror",name:"Mirror",keywords:["mirror","symmetry","reflect"],category:l,params:[{key:"axis",label:"Axis",type:"select",default:"vertical",options:[{value:"vertical",label:"Left → right"},{value:"horizontal",label:"Top → bottom"}]}],wgsl:a(`
fn effect(uv: vec2f) -> vec4f {
    var q = uv;
    if (P0().x < 0.5) { if (q.x > 0.5) { q.x = 1.0 - q.x; } } else { if (q.y > 0.5) { q.y = 1.0 - q.y; } }
    return src(q);
}`),pack:({p:e})=>[+("horizontal"===e.axis)]}),(0,t.defineShaderEffect)({type:"kadr.effect.tiltShift",name:"Tilt-Shift",keywords:["tilt shift","miniature","toy"],category:"Lens",params:[(0,t.numberParam)("radius","Blur, px",14,0,60,.5),(0,t.numberParam)("center","Center",.5,0,1,.01),(0,t.numberParam)("band","Sharp band",.18,.02,.8,.01)],wgsl:a(`
fn effect(uv: vec2f) -> vec4f {
    let half = P0().z * 0.5;
    let m = smoothstep(half, half * 3.0, abs(uv.y - P0().y));
    let c = disk_blur(uv, texel() * P0().x * PX() * m * 1.6);
    let y = luma(c.rgb);
    return vec4f(clamp(mix(vec3f(y), c.rgb, 1.2), vec3f(0.0), vec3f(1.0)), c.a);
}`),pack:({p:e})=>[(0,t.num)(e,"radius",14),(0,t.num)(e,"center",.5),(0,t.num)(e,"band",.18)]}),(0,t.defineShaderEffect)({type:"kadr.effect.nightVision",name:"Night Vision",keywords:["night vision","green","spy"],category:o,params:[(0,t.numberParam)("noise","Noise",.25,0,1,.01)],wgsl:a(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    var o = vec3f(0.2, 1.0, 0.3) * luma(c.rgb) * exp2(0.6);
    let n = max(grain_at(uv, fx.frame) + 0.5, 0.0) * P0().x;
    o = vec3f(1.0) - (vec3f(1.0) - o) * (vec3f(1.0) - vec3f(n * 0.2, n, n * 0.3));
    let a = aspect();
    let d = length((uv - vec2f(0.5)) * vec2f(a, 1.0)) / length(vec2f(a, 1.0));
    o = o * (1.0 - smoothstep(0.2, 0.62, d));
    return vec4f(clamp(o, vec3f(0.0), vec3f(1.0)), c.a);
}`),pack:({p:e})=>[(0,t.num)(e,"noise",.25)]}),(0,t.defineShaderEffect)({type:"kadr.effect.thermal",name:"Thermal",keywords:["thermal","heat","infrared"],category:o,params:[],wgsl:a(`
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
}`),pack:()=>[0]}),(0,t.defineShaderEffect)({type:"kadr.effect.glow",name:"Glow",keywords:["glow","bloom","dreamy","soft"],category:"Light",params:[(0,t.numberParam)("intensity","Intensity",.6,0,2,.01),(0,t.numberParam)("radius","Radius, px",20,0,120,1)],wgsl:a(`
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let b = disk_blur(uv, texel() * P0().y * PX() * 1.5);
    let bright = clamp((b.rgb - vec3f(0.6)) * 2.5, vec3f(0.0), vec3f(1.0)) * P0().x;
    return vec4f(vec3f(1.0) - (vec3f(1.0) - c.rgb) * (vec3f(1.0) - clamp(bright, vec3f(0.0), vec3f(1.0))), c.a);
}`),pack:({p:e})=>[(0,t.num)(e,"intensity",.6),(0,t.num)(e,"radius",20)]}),(0,t.defineShaderEffect)({type:"kadr.effect.mosaic",name:"Mosaic",keywords:["mosaic","pixelate","censor","blur face"],category:u,params:[(0,t.numberParam)("cellSize","Cell, px",24,2,200,1)],wgsl:a(`
fn effect(uv: vec2f) -> vec4f {
    let cell = max(2.0, P0().x * PX()) * texel();
    let base = floor(uv / cell) * cell;
    var acc = vec4f(0.0);
    acc += src(base + cell * vec2f(0.25, 0.25));
    acc += src(base + cell * vec2f(0.75, 0.25));
    acc += src(base + cell * vec2f(0.25, 0.75));
    acc += src(base + cell * vec2f(0.75, 0.75));
    return acc / 4.0;
}`),pack:({p:e})=>[(0,t.num)(e,"cellSize",24)]}),(0,t.defineShaderEffect)({type:"kadr.effect.chromaKey",name:"Chroma Key",keywords:["chroma key","green screen","keying","хромакей"],category:"Keying",params:[{key:"keyColor",label:"Key color",type:"color",default:"#1acc40"},(0,t.numberParam)("tolerance","Tolerance",.3,0,1,.01),(0,t.numberParam)("softness","Softness",.2,0,1,.01),(0,t.numberParam)("spill","Spill",.6,0,1,.01),{key:"matte",label:"Show matte",type:"boolean",default:!1}],wgsl:a(`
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
}`),pack:({p:e})=>[...(0,t.rgb)(e,"keyColor",[.1,.8,.25]),0,(0,t.num)(e,"tolerance",.3),(0,t.num)(e,"softness",.2),(0,t.num)(e,"spill",.6),(0,t.bool)(e,"matte")]}),(0,t.defineShaderEffect)({type:"kadr.effect.denoise",name:"Denoise",keywords:["denoise","noise reduction","clean","smooth skin"],category:u,params:[(0,t.numberParam)("level","Level",.02,0,.1,.001)],wgsl:a(`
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
}`),pack:({p:e})=>[(0,t.num)(e,"level",.02)]}),(0,t.defineShaderEffect)({type:"kadr.effect.colorWheels",name:"Color Wheels",keywords:["color wheels","lift gamma gain","grade","tint"],category:s,thumbnailParams:{shadowsTintX:-.7,shadowsTintY:-.5,highsTintX:.8,highsTintY:.3,mids:.05},params:[(0,t.numberParam)("shadowsTintX","Shadows tint X",0,-1,1,.01),(0,t.numberParam)("shadowsTintY","Shadows tint Y",0,-1,1,.01),(0,t.numberParam)("shadows","Shadows level",0,-.5,.5,.01),(0,t.numberParam)("midsTintX","Midtones tint X",0,-1,1,.01),(0,t.numberParam)("midsTintY","Midtones tint Y",0,-1,1,.01),(0,t.numberParam)("mids","Midtones level",0,-.5,.5,.01),(0,t.numberParam)("highsTintX","Highlights tint X",0,-1,1,.01),(0,t.numberParam)("highsTintY","Highlights tint Y",0,-1,1,.01),(0,t.numberParam)("highs","Highlights level",0,-.5,.5,.01)],wgsl:a(`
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
}`),pack:({p:e})=>[(0,t.num)(e,"shadowsTintX",0),(0,t.num)(e,"shadowsTintY",0),(0,t.num)(e,"shadows",0),0,(0,t.num)(e,"midsTintX",0),(0,t.num)(e,"midsTintY",0),(0,t.num)(e,"mids",0),0,(0,t.num)(e,"highsTintX",0),(0,t.num)(e,"highsTintY",0),(0,t.num)(e,"highs",0)]}),(0,t.defineShaderEffect)({type:"kadr.effect.mask",name:"Shape Mask",keywords:["mask","shape","ellipse","vignette mask"],category:u,params:[{key:"shape",label:"Shape",type:"select",default:"ellipse",options:[{value:"ellipse",label:"Ellipse"},{value:"rectangle",label:"Rectangle"},{value:"linear",label:"Linear"},{value:"mirror",label:"Band"}]},(0,t.numberParam)("x","Center X",.5,0,1,.01),(0,t.numberParam)("y","Center Y",.5,0,1,.01),(0,t.numberParam)("width","Width",.6,.01,2,.01),(0,t.numberParam)("height","Height",.6,.01,2,.01),(0,t.numberParam)("rotation","Rotation, °",0,-180,180,1),(0,t.numberParam)("feather","Feather",.05,0,.5,.005),{key:"invert",label:"Invert",type:"boolean",default:!1}],wgsl:a(`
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
}`),pack:({p:e})=>[Math.max(0,["ellipse","rectangle","linear","mirror"].indexOf(String(e.shape??"ellipse"))),(0,t.num)(e,"x",.5),(0,t.num)(e,"y",.5),(0,t.num)(e,"width",.6),(0,t.num)(e,"height",.6),(0,t.num)(e,"rotation",0)*Math.PI/180,(0,t.num)(e,"feather",.05),(0,t.bool)(e,"invert")]})];e.s(["kadrEffects",0,c])},236466,e=>{"use strict";var t=e.i(419549);let r=`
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
`,a=e=>`${r}${e}`,n={shake:a(`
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
}`),pulse:a(`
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
}`),blur:a(`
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
}`),glow:a(`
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
}`),chroma:a(`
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
}`),glitch:a(`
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
}`),vhs:a(`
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
}`),film:a(`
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
}`),leak:a(`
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
}`),flash:a(`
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
}`),style:a(`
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
}`),mirror:a(`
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
}`),distort:a(`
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
}`),frame:a(`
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
}`),weather:a(`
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
}`),party:a(`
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
}`)},i="Lens",l="Camera",o="Blur",s="Light",u="Glitch",c="Retro",f="Film",m="Style",d="Distort",h="Frame",p="Weather",v="Party",g=[{id:"heartbeat",name:"Heartbeat",ru:"сердцебиение",family:"shake",category:l,base:[.004,1.2,.5,.05,1,0],strengthSlots:[0,3],speed:[1,1.2]},{id:"drunk",name:"Drunk",ru:"пьяная камера",family:"shake",category:l,base:[.02,.4,5,.06,0,0],strengthSlots:[0,2],speed:[1,.4]},{id:"bounce",name:"Bounce",ru:"прыжки",family:"shake",category:l,base:[.025,1.5,1,.04,2,0],strengthSlots:[0,2],speed:[1,1.5]},{id:"stepShake",name:"Glitch Shake",ru:"рывки",family:"shake",category:l,base:[.015,8,1.5,.03,3,0],strengthSlots:[0,2],speed:[1,8]},{id:"beatPulse",name:"Beat Pulse",ru:"пульс под бит",family:"pulse",category:l,base:[.12,2,0,.6],speed:[1,2]},{id:"breathe",name:"Breathe",ru:"дыхание",family:"pulse",category:l,base:[.05,.4,1,0],speed:[1,.4]},{id:"zoomBounce",name:"Zoom Bounce",ru:"зум-прыжок",family:"pulse",category:l,base:[.1,1.5,3,.3],speed:[1,1.5]},{id:"spinBlur",name:"Spin Blur",ru:"вращение",family:"blur",category:o,base:[1,1,0,.5]},{id:"motionBlur",name:"Motion Blur",ru:"смаз движения",family:"blur",category:o,base:[1,2,0,.5],params:[{key:"angle",label:"Angle, °",slot:2,default:0,min:0,max:180,step:1}]},{id:"softGlow",name:"Soft Glow",ru:"мягкое свечение",family:"blur",category:o,base:[.7,4,0,.5]},{id:"defocus",name:"Defocus",ru:"расфокус",family:"blur",category:o,base:[1,5,0,.5]},{id:"bloom",name:"Bloom",ru:"блум",family:"glow",category:s,base:[.8,.6,0,1]},{id:"starFilter",name:"Star Filter",ru:"звёздный фильтр",family:"glow",category:s,base:[1,.7,2,1]},{id:"anamorphicStreak",name:"Anamorphic Streak",ru:"анаморфный блик",family:"glow",category:s,base:[1,.72,3,1]},{id:"halation",name:"Halation",ru:"ореол плёнки",family:"glow",category:f,base:[.8,.6,4,1]},{id:"rgbWave",name:"RGB Wave",ru:"RGB волна",family:"chroma",category:u,base:[1,1,1],speed:[2,1]},{id:"prism",name:"Prism",ru:"призма",family:"chroma",category:s,base:[1,2,1]},{id:"digitalGlitch",name:"Digital Glitch",ru:"цифровой глитч",family:"glitch",category:u,base:[1,1,0,1],speed:[1,1]},{id:"blockGlitch",name:"Block Glitch",ru:"блоки",family:"glitch",category:u,base:[1,1,1,1],speed:[1,1]},{id:"scanTear",name:"Scan Tear",ru:"разрыв строк",family:"glitch",category:u,base:[1,1,2,1],speed:[1,1]},{id:"dataSmear",name:"Data Smear",ru:"датамош",family:"glitch",category:u,base:[1,1,3,1],speed:[1,1]},{id:"signalLoss",name:"Signal Loss",ru:"потеря сигнала",family:"glitch",category:u,base:[1,1,4,1],speed:[1,1]},{id:"pixelSort",name:"Pixel Sort",ru:"сортировка пикселей",family:"glitch",category:u,base:[1,1,5,1],speed:[1,1]},{id:"vhsPro",name:"VHS Tape",ru:"кассета VHS",family:"vhs",category:c,base:[1,1,1,0]},{id:"vhsTracking",name:"VHS Tracking",ru:"трекинг VHS",family:"vhs",category:c,base:[1,1,1,1]},{id:"nightCam",name:"Night Cam",ru:"ночная камера",family:"vhs",category:c,base:[1,1.4,.6,2]},{id:"camcorder90s",name:"Camcorder 90s",ru:"камкордер 90-х",family:"vhs",category:c,base:[.8,.8,.8,3]},{id:"crt",name:"CRT Screen",ru:"кинескоп",family:"style",category:c,base:[1,1,0,0]},{id:"pixelArt",name:"Pixel Art",ru:"пиксель-арт",family:"style",category:c,base:[1,8,1,6]},{id:"gameboy",name:"Handheld Console",ru:"консоль",family:"style",category:c,base:[1,4,10,0],color:"#9bbc0f",color2:"#0f380f"},{id:"film8mm",name:"8mm",ru:"8 мм",family:"film",category:f,base:[1,1.4,.8,2]},{id:"film16mm",name:"16mm",ru:"16 мм",family:"film",category:f,base:[1,.8,.4,3]},{id:"gateWeave",name:"Gate Weave",ru:"дрожание кадра",family:"film",category:f,base:[1,.4,0,4]},{id:"burnedEdges",name:"Burned Edges",ru:"прожжённые края",family:"film",category:f,base:[1,.6,.3,5]},{id:"leakRainbow",name:"Rainbow Leak",ru:"радужный засвет",family:"leak",category:s,base:[.8,1,4,0],speed:[1,1]},{id:"cornerBurn",name:"Corner Burn",ru:"угловой засвет",family:"leak",category:s,base:[.9,1,1,0],speed:[1,1],color:"#ff6a1a"},{id:"lightSweep",name:"Light Sweep",ru:"световая полоса",family:"leak",category:s,base:[.8,1,2,30],speed:[1,1],color:"#fff2d6"},{id:"flickerLight",name:"Flicker Light",ru:"мерцание",family:"leak",category:s,base:[.7,1,3,0],speed:[1,1],color:"#ffd7a1"},{id:"cameraFlash",name:"Camera Flash",ru:"фотовспышка",family:"flash",category:s,base:[1,1.5,2],speed:[1,1.5],color:"#ffffff"},{id:"sketch",name:"Sketch",ru:"скетч",family:"style",category:m,base:[1,1,8,0]},{id:"emboss",name:"Emboss",ru:"тиснение",family:"style",category:m,base:[1,1,9,0]},{id:"dither",name:"1-bit Dither",ru:"дизеринг",family:"style",category:m,base:[1,2,10,0],color:"#f2f2f2",color2:"#111111"},{id:"mirrorQuad",name:"Quad Mirror",ru:"четыре зеркала",family:"mirror",category:i,base:[2,2,0,1],strengthSlots:[]},{id:"tiles",name:"Tiles",ru:"плитка",family:"mirror",category:i,base:[4,2,0,1],strengthSlots:[],params:[{key:"tiles",label:"Tiles per side",slot:1,default:2,min:2,max:6,step:1}]},{id:"fisheye",name:"Fisheye",ru:"рыбий глаз",family:"distort",category:d,base:[1.2,1,0,1]},{id:"bulge",name:"Bulge",ru:"выпуклость",family:"distort",category:d,base:[1,1,1,1]},{id:"pinch",name:"Pinch",ru:"щипок",family:"distort",category:d,base:[1,1,2,1]},{id:"swirl",name:"Swirl",ru:"водоворот",family:"distort",category:d,base:[1,1,3,1]},{id:"wave",name:"Wave",ru:"волна",family:"distort",category:d,base:[1,1,4,1],speed:[1,1]},{id:"ripple",name:"Ripple",ru:"рябь",family:"distort",category:d,base:[1,1,5,1],speed:[1,1]},{id:"water",name:"Water",ru:"вода",family:"distort",category:d,base:[1,1,6,1],speed:[1,1]},{id:"glass",name:"Glass Blocks",ru:"стеклоблоки",family:"distort",category:d,base:[1,1,7,1]},{id:"jelly",name:"Jelly",ru:"желе",family:"distort",category:d,base:[1,1,8,1],speed:[1,1]},{id:"vignetteOval",name:"Vignette Oval",ru:"виньетка овал",family:"frame",category:h,base:[1,0,2,.3]},{id:"lensDirt",name:"Lens Dirt",ru:"грязь на линзе",family:"frame",category:h,base:[1,0,3,0]},{id:"anamorphicLook",name:"Anamorphic Look",ru:"анаморфот",family:"frame",category:h,base:[1,2.39,4,0]},{id:"rain",name:"Rain",ru:"дождь",family:"weather",category:p,base:[1,1,0,1],speed:[1,1]},{id:"snow",name:"Snow",ru:"снег",family:"weather",category:p,base:[1,1,1,1],speed:[1,1]},{id:"dust",name:"Floating Dust",ru:"пылинки",family:"weather",category:p,base:[1,1,2,1],speed:[1,1]},{id:"sparkles",name:"Sparkles",ru:"блёстки",family:"weather",category:p,base:[1,1,3,1],speed:[1,1]},{id:"bokehLights",name:"Bokeh Lights",ru:"боке",family:"weather",category:p,base:[1,1,4,1],speed:[1,1]},{id:"fog",name:"Fog",ru:"туман",family:"weather",category:p,base:[1,1,5,1],speed:[1,1]},{id:"disco",name:"Disco Lights",ru:"диско",family:"party",category:v,base:[1,1,0],speed:[1,1]},{id:"neonPulse",name:"Neon Pulse",ru:"неоновый пульс",family:"party",category:v,base:[.8,1,1],speed:[1,1]},{id:"colorCycle",name:"Colour Cycle",ru:"переливы цвета",family:"party",category:v,base:[1,1,2],speed:[1,1]},{id:"lasers",name:"Lasers",ru:"лазеры",family:"party",category:v,base:[1,1,3],speed:[1,1]},{id:"colorStrobe",name:"Colour Strobe",ru:"цветной строб",family:"party",category:v,base:[.8,1,4],speed:[1,1]}].map(function(e){let r=e.strengthSlots??[0],a=[];for(let n of(r.length>0&&a.push((0,t.numberParam)("strength","Strength, %",100,0,200,1)),e.speed&&a.push((0,t.numberParam)("speed","Speed",e.speed[1],.05,Math.max(10,3*e.speed[1]),.05)),e.color&&a.push({key:"color",label:"Colour",type:"color",default:e.color}),e.color2&&a.push({key:"color2",label:"Colour 2",type:"color",default:e.color2}),e.params??[]))a.push((0,t.numberParam)(n.key,n.label,n.default,n.min,n.max,n.step));return(0,t.defineShaderEffect)({type:`pro.fx.${e.id}`,name:e.name,keywords:[e.name.toLowerCase(),e.ru,e.family],category:e.category,params:a,shader:`pro.fx.family.${e.family}`,wgsl:n[e.family],pack:({p:a})=>{let n=Array(32).fill(0);e.base.forEach((e,t)=>{n[t]=e});let i=(0,t.num)(a,"strength",100)/100;for(let t of r)n[t]=e.base[t]*i;for(let r of(e.speed&&(n[e.speed[0]]=(0,t.num)(a,"speed",e.speed[1])),e.params??[]))n[r.slot]=(0,t.num)(a,r.key,r.default);if(e.color){let[e,r,i]=(0,t.rgb)(a,"color",[1,1,1]);n[8]=e,n[9]=r,n[10]=i}if(e.color2){let[e,r,i]=(0,t.rgb)(a,"color2",[0,0,0]);n[12]=e,n[13]=r,n[14]=i}return n}})});e.s(["proEffects",0,g])},885271,e=>e.a(async(t,r)=>{try{var a=e.i(566290),n=e.i(681390),i=e.i(943922),l=e.i(369284),o=e.i(236466),s=t([a]);[a]=s.then?(await s)():s;let u=[...n.studioEffects,...l.kadrEffects,...o.proEffects,a.colorEffect,i.gradeEffect];e.s(["studioEffectDefinitions",0,u]),r()}catch(e){r(e)}},!1),961725,e=>e.a(async(t,r)=>{try{var a=e.i(567157),n=e.i(971110),i=e.i(885271),l=t([a,i]);[a,i]=l.then?(await l)():l;let o=[...i.studioEffectDefinitions,n.blurEffectDefinition],s="Short-form",u=[s,"Camera","Light","Glitch","Retro","Film","Blur","Style","Distort","Frame","Weather","Party","Lens","Tools"],c={"studio.zoomPunch":{category:s},"studio.shake":{category:s},"studio.glitch":{category:s},"studio.zoomBlur":{category:s},"studio.rgbSplit":{category:s},"studio.vhs":{category:s},"studio.lightLeak":{category:s},"kadr.effect.oldFilm":{category:s},"studio.handheld":{category:"Camera"},"studio.kenBurns":{category:"Camera"},"studio.flash":{category:"Light"},"kadr.effect.glow":{category:"Light"},"studio.vignette":{category:"Light"},"studio.grain":{category:"Retro"},"kadr.effect.filmLook":{category:"Retro"},"kadr.effect.letterbox":{category:"Retro"},"kadr.effect.duotone":{category:"Style"},"kadr.effect.blackWhite":{category:"Style"},"kadr.effect.posterize":{category:"Style"},"kadr.effect.halftone":{category:"Style"},"kadr.effect.comic":{category:"Style"},"kadr.effect.neon":{category:"Style"},"kadr.effect.nightVision":{category:"Style"},"kadr.effect.thermal":{category:"Style"},"kadr.effect.kaleidoscope":{category:"Lens"},"kadr.effect.mirror":{category:"Lens"},"kadr.effect.tiltShift":{category:"Lens"},"kadr.effect.mosaic":{category:"Lens"},blur:{category:"Lens"},"studio.sharpen":{category:"Tools"},"kadr.effect.colorWheels":{hidden:!0},"kadr.effect.denoise":{hidden:!0},"kadr.effect.mask":{hidden:!0},"kadr.effect.chromaKey":{hidden:!0}};e.s(["EFFECT_CATEGORY_ORDER",0,u,"EFFECT_TRENDING",0,s,"registerDefaultEffects",0,function(){for(let e of o)a.effectsRegistry.has(e.type)||a.effectsRegistry.register({key:e.type,definition:function(e){let t=c[e.type];return t?{...e,...t}:e}(e)})}]),r()}catch(e){r(e)}},!1),603747,e=>e.a(async(t,r)=>{try{e.s(["EFFECT_TARGET_ELEMENT_TYPES",()=>v,"buildDefaultEffectInstance",()=>h,"buildEffectTimeContext",()=>d,"resolveEffectPasses",()=>f,"validateEffectResources",()=>m]);var a=e.i(99184),n=e.i(205087),i=e.i(567157),l=e.i(724978),o=e.i(11978),s=e.i(896714),u=e.i(961725),c=t([n,i,o,u]);[n,i,o,u]=c.then?(await c)():c;let p=new WeakMap;function f({definition:e,effectParams:t,width:r,height:a,time:i}){let o=e.renderer,s=t,u=p.get(e);o.staticPasses&&!u&&(u=new WeakMap,p.set(e,u));let c=u?.get(s);if(c)return(0,l.pinPassLuts)(c),c;e.params.some(e=>!(e.key in t))&&(t={...(0,n.buildDefaultParamValues)(e.params),...t});let m=o.buildPasses?.({effectParams:t,width:r,height:a,time:i})??o.passes.map(e=>({shader:e.shader,uniforms:e.uniforms({effectParams:t,width:r,height:a,time:i})}));return(0,l.pinPassLuts)(m),u?.set(s,m),m}function m({definition:e,effectParams:t}){if(!e.validateResources)return[];let r=e.params.some(e=>!(e.key in t))?{...(0,n.buildDefaultParamValues)(e.params),...t}:t;return e.validateResources(r)}function d({localTicks:e,durationTicks:t,ticksPerSecond:r,fps:a}){let n=Math.max(0,e/r),i=Math.max(0,t/r);return{time:n,duration:i,progress:i>0?Math.min(1,n/i):0,frame:Math.round(n*(a>0?a:30))}}let v=s.VISUAL_ELEMENT_TYPES;function h({effectType:e}){let t=i.effectsRegistry.get(e),r=(0,n.buildDefaultParamValues)(t.params);return{id:(0,a.generateUUID)(),type:e,params:r,enabled:!0}}r()}catch(e){r(e)}},!1),961997,e=>{"use strict";e.s(["capitalizeFirstLetter",0,function({string:e}){return e.charAt(0).toUpperCase()+e.slice(1)},"uppercase",0,function({string:e}){return e.toUpperCase()}])},799153,e=>e.a(async(t,r)=>{try{e.s(["buildEffectElement",()=>S,"buildElementFromMedia",()=>A,"buildGraphicElement",()=>_,"buildLibraryAudioElement",()=>T,"buildStickerElement",()=>E,"buildTextElement",()=>P,"canElementBeHidden",()=>b,"canElementHaveAudio",()=>p,"getElementFontFamilies",()=>I,"getElementsAtTime",()=>C,"hasElementEffects",()=>x,"hasMediaId",()=>w,"isMaskableElement",()=>g,"isRetimableElement",()=>y,"isVisualElement",()=>v,"requiresMediaId",()=>M]);var a=e.i(419619),n=e.i(11978),i=e.i(896714),l=e.i(863295),o=e.i(603747),s=e.i(567157),u=e.i(269214),c=e.i(205087),f=e.i(961997),m=e.i(221836),d=e.i(220476),h=t([a,n,l,o,s,u,c,m,d]);function p(e){return"audio"===e.type||"video"===e.type}function v(e){return i.VISUAL_ELEMENT_TYPES.includes(e.type)}function g(e){return i.MASKABLE_ELEMENT_TYPES.includes(e.type)}function y(e){return i.RETIMABLE_ELEMENT_TYPES.includes(e.type)}function b(e){return v(e)||"effect"===e.type}function x({element:e}){return v(e)&&(e.effects?.length??0)>0}function w(e){return"mediaId"in e}function M({element:e}){return"video"===e.type||"image"===e.type||"audio"===e.type&&"upload"===e.sourceType}function k({type:e}){return(0,c.buildDefaultParamValues)((0,c.getBuiltInElementParams)({type:e}))}function P({raw:e,startTime:t}){return{type:"text",name:e.name??l.DEFAULTS.text.element.name,duration:e.duration??a.DEFAULT_NEW_ELEMENT_DURATION,startTime:t,trimStart:d.ZERO_MEDIA_TIME,trimEnd:d.ZERO_MEDIA_TIME,params:{...k({type:"text"}),...e.params??{}}}}function S({effectType:e,startTime:t,duration:r}){let n=(0,o.buildDefaultEffectInstance)({effectType:e});return{type:"effect",name:s.effectsRegistry.get(e).name||(0,f.capitalizeFirstLetter)({string:n.type}),effectType:e,params:n.params,duration:r??a.DEFAULT_NEW_ELEMENT_DURATION,startTime:t,trimStart:d.ZERO_MEDIA_TIME,trimEnd:d.ZERO_MEDIA_TIME}}function E({stickerId:e,name:t,startTime:r,intrinsicWidth:n,intrinsicHeight:i}){let l=e.split(":").slice(1).pop()?.replaceAll("-"," ")??e;return{type:"sticker",name:t??l,stickerId:e,intrinsicWidth:n,intrinsicHeight:i,duration:a.DEFAULT_NEW_ELEMENT_DURATION,startTime:r,trimStart:d.ZERO_MEDIA_TIME,trimEnd:d.ZERO_MEDIA_TIME,params:k({type:"sticker"})}}function _({definitionId:e,name:t,startTime:r,params:n}){let i=(0,u.buildDefaultGraphicInstance)({definitionId:e});return{type:"graphic",name:t??(0,f.capitalizeFirstLetter)({string:i.definitionId}),definitionId:i.definitionId,params:function({base:e,overrides:t}){let r={...e};for(let[e,a]of Object.entries(t??{}))void 0!==a&&(r[e]=a);return r}({base:{...k({type:"graphic"}),...i.params},overrides:n}),duration:a.DEFAULT_NEW_ELEMENT_DURATION,startTime:r,trimStart:d.ZERO_MEDIA_TIME,trimEnd:d.ZERO_MEDIA_TIME}}function A({mediaId:e,mediaType:t,name:r,duration:a,startTime:n,buffer:i}){switch(t){case"audio":return function({mediaId:e,name:t,duration:r,startTime:a,buffer:n}){let i={type:"audio",sourceType:"upload",mediaId:e,name:t,duration:r,startTime:a,trimStart:d.ZERO_MEDIA_TIME,trimEnd:d.ZERO_MEDIA_TIME,sourceDuration:r,params:k({type:"audio"})};return n&&(i.buffer=n),i}({mediaId:e,name:r,duration:a,startTime:n,buffer:i});case"video":return function({mediaId:e,name:t,duration:r,startTime:a}){return{type:"video",mediaId:e,name:t,duration:r,startTime:a,trimStart:d.ZERO_MEDIA_TIME,trimEnd:d.ZERO_MEDIA_TIME,sourceDuration:r,isSourceAudioEnabled:!0,hidden:!1,params:k({type:"video"})}}({mediaId:e,name:r,duration:a,startTime:n});case"image":return function({mediaId:e,name:t,duration:r,startTime:a}){return{type:"image",mediaId:e,name:t,duration:r,startTime:a,trimStart:d.ZERO_MEDIA_TIME,trimEnd:d.ZERO_MEDIA_TIME,hidden:!1,params:k({type:"image"})}}({mediaId:e,name:r,duration:a,startTime:n})}}function T({sourceUrl:e,name:t,duration:r,startTime:a,buffer:n}){let i={type:"audio",sourceType:"library",sourceUrl:e,name:t,duration:r,startTime:a,trimStart:d.ZERO_MEDIA_TIME,trimEnd:d.ZERO_MEDIA_TIME,sourceDuration:r,params:k({type:"audio"})};return n&&(i.buffer=n),i}function C({tracks:e,time:t}){let r=[];for(let a of[...e.overlay,e.main,...e.audio])for(let e of a.elements){let n=e.startTime,i=e.startTime+e.duration;t>n&&t<i&&r.push({trackId:a.id,elementId:e.id})}return r}function I({tracks:e}){let t=new Set;for(let r of[...e.overlay,e.main,...e.audio])for(let e of r.elements)if("text"===e.type&&"string"==typeof e.params.fontFamily&&t.add(e.params.fontFamily),"masks"in e)for(let r of e.masks??[])"text"===r.type&&r.params.fontFamily&&t.add(r.params.fontFamily);return[...t]}[a,n,l,o,s,u,c,m,d]=h.then?(await h)():h,r()}catch(e){r(e)}},!1),939738,e=>e.a(async(t,r)=>{try{var a=e.i(553078),n=e.i(456323),i=e.i(863295),l=e.i(205087),o=e.i(848227),s=t([a,n,i,l]);function u({element:e}){return!1!==e.isSourceAudioEnabled}function c({element:e}){return!u({element:e})}function f(e,t){return"video"===e.type&&u({element:e})&&!!t&&!1!==t.hasAudio}[a,n,i,l]=s.then?(await s)():s,e.s(["buildSeparatedAudioElement",0,function({sourceElement:e}){let t=(0,l.getBuiltInElementParams)({type:"audio"}),r=new Set(t.map(({key:e})=>e)),a=Object.fromEntries(Object.entries(e.params).filter(([e])=>r.has(e)||o.AUDIO_FX.some(({id:t,param:r})=>e.startsWith(r+".")||e===(0,o.fxAppliedKey)(t)))),s={};for(let{key:r,keyframable:a}of t)!1!==a&&e.animations?.[r]&&(s[r]=e.animations[r]);return{type:"audio",sourceType:"upload",mediaId:e.mediaId,detachedFrom:e.id,name:e.name,duration:e.duration,startTime:e.startTime,trimStart:e.trimStart,trimEnd:e.trimEnd,sourceDuration:e.sourceDuration,params:{...a,volume:"number"==typeof e.params.volume?e.params.volume:i.DEFAULTS.element.volume,muted:!0===e.params.muted},retime:e.retime?{rate:e.retime.rate,maintainPitch:e.retime.maintainPitch,...e.retime.mode?{mode:e.retime.mode}:{},...e.retime.curve?{curve:{...e.retime.curve,points:e.retime.curve.points.map(e=>({...e}))}}:{}}:void 0,animations:(0,n.cloneAnimations)({animations:s,shouldRegenerateKeyframeIds:!0})}},"canExtractSourceAudio",0,f,"canToggleSourceAudio",0,function(e,t){return"video"===e.type&&c({element:e})||f(e,t)},"detachedSoundOf",0,function({video:e,tracks:t}){let r=e=>[e.trimStart,e.trimStart+e.duration*(e.retime&&e.retime.rate>0?e.retime.rate:1)],a=e=>[e.startTime,e.startTime+e.duration],n=(e,t)=>e[0]<t[1]&&e[1]>t[0],i=r(e),l=[...t.overlay,t.main].flatMap(e=>e.elements.filter(e=>"video"===e.type)),o=new Map(l.map(e=>[e.id,e])),s=t.audio.flatMap(t=>t.elements.filter(t=>"upload"===t.sourceType&&t.mediaId===e.mediaId).map(e=>({trackId:t.id,element:e}))),u=t=>l.find(i=>i.id!==e.id&&!1===i.isSourceAudioEnabled&&i.mediaId===t.mediaId&&n(r(i),r(t))&&n(a(i),a(t))),c=[],f=[];for(let{trackId:t,element:a}of s){if(!a.detachedFrom)continue;let l=o.get(a.detachedFrom),s=l?.mediaId===a.mediaId&&n(r(l),r(a));if(!(a.detachedFrom===e.id||n(r(a),i)&&!s))continue;if(l?.id===e.id&&s){c.push({trackId:t,elementId:a.id});continue}let m=u(a);m?f.push({trackId:t,elementId:a.id,to:m.id}):c.push({trackId:t,elementId:a.id})}if(c.length||f.length)return{remove:c,retag:f};let m=s.filter(({element:e})=>!e.detachedFrom&&n(r(e),i)).sort((t,r)=>Math.abs(t.element.startTime-e.startTime)-Math.abs(r.element.startTime-e.startTime))[0];return{remove:m?[{trackId:m.trackId,elementId:m.element.id}]:[],retag:[]}},"doesElementHaveEnabledAudio",0,function({element:e,mediaAsset:t}){return"audio"===e.type||!!t&&!1!==t.hasAudio&&u({element:e})},"getSourceAudioActionLabel",0,function({element:e}){return c({element:e})?"Recover audio":"Extract audio"},"isSourceAudioSeparated",0,c]),r()}catch(e){r(e)}},!1),994774,e=>{"use strict";e.s(["BASE_TIMELINE_PIXELS_PER_SECOND",0,50,"TIMELINE_ZOOM_MAX",0,100,"TIMELINE_ZOOM_MIN",0,.1])},810278,e=>e.a(async(t,r)=>{try{var a=e.i(994774),n=e.i(221836),i=e.i(220476),l=t([n,i]);function o({minZoom:e,maxZoom:t}){return Number.isFinite(e)&&e>0&&(!Number.isFinite(t)||t>e)?e:Number.isFinite(t)&&t>0?t/100:.001}[n,i]=l.then?(await l)():l,e.s(["getTimelinePaddingPx",0,function({containerWidth:e,zoomLevel:t,minZoom:r}){let n=Number.isFinite(e)&&e>0?e:0,i=Math.max(0,Math.min(1,function({zoomLevel:e,minZoom:t}){let r=a.TIMELINE_ZOOM_MAX-t;return r>0?(e-t)/r:0}({zoomLevel:t,minZoom:r}))),l=Math.min(i/.2,1);return n*(.75-.6*l)},"getTimelineZoomMin",0,function({duration:e,containerWidth:t}){let r=Number.isFinite(e)?Math.max(e/i.TICKS_PER_SECOND,1):1,n="number"==typeof t&&Number.isFinite(t)&&t>0?t:1e3,l=.25*n/(r*a.BASE_TIMELINE_PIXELS_PER_SECOND);return Math.max(1e-6,Math.min(a.TIMELINE_ZOOM_MAX,l))},"sliderToZoom",0,function({sliderPosition:e,minZoom:t,maxZoom:r=a.TIMELINE_ZOOM_MAX}){let n=Math.max(0,Math.min(1,e)),i=o({minZoom:t,maxZoom:r}),l=Number.isFinite(r)&&r>i?r:100*i;return i*(l/i)**n},"zoomToSlider",0,function({zoomLevel:e,minZoom:t,maxZoom:r=a.TIMELINE_ZOOM_MAX}){let n=o({minZoom:t,maxZoom:r}),i=Number.isFinite(r)&&r>n?r:100*n,l=Math.max(n,Math.min(i,Number.isFinite(e)?e:n));return Math.log(l/n)/Math.log(i/n)}]),r()}catch(e){r(e)}},!1),492621,e=>e.a(async(t,r)=>{try{var a=e.i(994774),n=e.i(221836),i=e.i(220476),l=t([n,i]);function o({zoomLevel:e}){return a.BASE_TIMELINE_PIXELS_PER_SECOND*e}function s({time:e,zoomLevel:t}){return e/i.TICKS_PER_SECOND*o({zoomLevel:t})}[n,i]=l.then?(await l)():l,e.s(["TIMELINE_INDICATOR_LINE_WIDTH_PX",0,2,"getCenteredLineLeft",0,function({centerPixel:e,lineWidthPx:t=2}){return e-t/2},"getTimelinePixelsPerSecond",0,o,"timelineTimeToPixels",0,s,"timelineTimeToSnappedPixels",0,function({time:e,zoomLevel:t,devicePixelRatio:r}){let a=s({time:e,zoomLevel:t});return function({pixel:e,devicePixelRatio:t}){let r=function({devicePixelRatio:e}){return"number"==typeof e&&Number.isFinite(e)&&e>0?e:Number.isFinite(window.devicePixelRatio)&&window.devicePixelRatio>0?window.devicePixelRatio:1}({devicePixelRatio:t});return Math.round(e*r)/r}({pixel:a,devicePixelRatio:r})}]),r()}catch(e){r(e)}},!1),11978,e=>e.a(async(t,r)=>{try{e.s(["calculateTotalDuration",()=>c]);var a=e.i(221836),n=e.i(220476);e.i(896714);var i=e.i(799153),l=e.i(939738),o=e.i(810278),s=e.i(492621),u=t([a,n,i,l,o,s]);function c({tracks:e}){let t=[...e.overlay,e.main,...e.audio];if(0===t.length)return n.ZERO_MEDIA_TIME;let r=n.ZERO_MEDIA_TIME;for(let e of t)for(let t of e.elements){let e=(0,n.addMediaTime)({a:t.startTime,b:t.duration});e>r&&(r=e)}return r}[a,n,i,l,o,s]=u.then?(await u)():u,r()}catch(e){r(e)}},!1),240003,e=>{"use strict";let t="compound.outerMix",r=(e,t=0)=>"number"==typeof e&&Number.isFinite(e)?e:t,a=(e,t)=>{let r=e?.[t]?.keys;return Array.isArray(r)&&r.length>0},n=/^fx\.[a-z]+$/;function i(e){let r=e?.[t];return Array.isArray(r)?r:[]}let l=["video","image","text","sticker","graphic"],o=e=>"string"==typeof e&&""!==e&&"none"!==e;e.s(["OUTER_MIX",0,t,"hasCompoundPicture",0,function(e){let t=e.params,r=e.effects;return Array.isArray(r)&&r.length>0||o(t["anim.in"])||o(t["anim.out"])||o(t["anim.loop"])||!0===t["shadow.enabled"]},"hasCompoundSound",0,function(e,t){let l=e.params;return t||!0===l.muted||0!==r(l.volume)||r(l.fadeIn)>0||r(l.fadeOut)>0||i(l).length>0||!0===l.duckUnderVoice||0!==r(l.pan)||a(e.animations,"volume")||Object.keys(l).some(e=>n.test(e)&&!0===l[e])},"isTrackMuted",0,e=>"muted"in e&&!0===e.muted,"readOuterMix",0,i,"withCompoundPicture",0,function(e,t){if(!l.includes(e.type))return e;let r=e,a=t.effects;if(Array.isArray(a)&&a.length>0){let n=e.effects??[],i=new Set(n.map(e=>e.id)),l=a.filter(e=>!i.has(e.id)).map(e=>({...e,id:`${e.id}~${t.id}`}));r={...r,effects:[...n,...l]};let o=t.startTime-e.startTime,s={};for(let e of l){let r=`effects.${e.id?.slice(0,-(t.id.length+1))}.`;for(let[a,n]of Object.entries(t.animations??{})){if(!a.startsWith(r)||!n)continue;let t=n.keys;s[`effects.${e.id}.${a.slice(r.length)}`]=Array.isArray(t)?{...n,keys:t.map(e=>({...e,time:e.time+o}))}:n}}Object.keys(s).length>0&&(r={...r,animations:{...r.animations??{},...s}})}let n=t.params,i={...r.params},s=!1,u=e=>{for(let t of e)void 0!==n[t]&&(i[t]=n[t]);s=!0};return o(n["anim.in"])&&!o(i["anim.in"])&&e.startTime<=t.startTime+1&&u(["anim.in","anim.inDuration"]),o(n["anim.out"])&&!o(i["anim.out"])&&e.startTime+e.duration>=t.startTime+t.duration-1&&u(["anim.out","anim.outDuration"]),o(n["anim.loop"])&&!o(i["anim.loop"])&&u(["anim.loop","anim.loopDuration"]),!0===n["shadow.enabled"]&&!0!==i["shadow.enabled"]&&u(Object.keys(n).filter(e=>e.startsWith("shadow."))),s?{...r,params:i}:r},"withCompoundSound",0,function(e,l,o){if("audio"!==e.type&&"video"!==e.type)return e;let s=l.params,u={...e.params};(o||!0===s.muted)&&(u.muted=!0);let c=a(l.animations,"volume");for(let[t,i]of(c||0===r(s.volume)||(u.volume=Math.max(-60,Math.min(20,r(u.volume)+r(s.volume)))),!0===s.duckUnderVoice&&"yes"!==u.voiceRole&&(u.duckUnderVoice=!0),0===r(s.pan)||a(e.animations,"pan")||(u.pan=Math.max(-100,Math.min(100,r(u.pan)+r(s.pan)))),Object.entries(s)))if(n.test(t)&&!0===i&&!0!==u[t])for(let[e,r]of(u[t]=!0,Object.entries(s)))e.startsWith(`${t}.`)&&(u[e]=r);if(r(s.fadeIn)>0||r(s.fadeOut)>0||c){let e={start:l.startTime,duration:l.duration,fadeIn:Math.max(0,r(s.fadeIn)),fadeOut:Math.max(0,r(s.fadeOut)),...c?{volume:{base:r(s.volume),animations:{volume:l.animations?.volume}}}:{}};u[t]=[...i(u),e]}let f=i(s);return f.length&&(u[t]=[...i(u),...f]),{...e,params:u}}])},274819,e=>{"use strict";let t=`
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
`,r=null,a=0,n=new Map;async function i({handle:e,path:l,name:o,parts:s}){if("function"==typeof e.createWritable){let t=await e.createWritable();try{for(let e of s)await t.write(e);await t.close()}catch(e){try{await t.abort()}catch{}throw e}return}await new Promise((e,i)=>{let u=++a;n.set(u,{resolve:e,reject:i});try{(function(){let e;if(r)return r;let a=URL.createObjectURL(new Blob([t],{type:"text/javascript"}));try{e=new Worker(a)}finally{URL.revokeObjectURL(a)}return e.onmessage=e=>{let t=n.get(e.data.id);if(!t)return;if(n.delete(e.data.id),e.data.ok)return t.resolve();let r=Error(e.data.message||"The file could not be written");e.data.name&&(r.name=e.data.name),t.reject(r)},e.onerror=()=>{let t=Error("The file writer could not start");for(let e of n.values())e.reject(t);n.clear(),r===e&&(r=null)},r=e,e})().postMessage({id:u,path:l,name:o,parts:s})}catch(e){n.delete(u),i(e instanceof Error?e:Error(String(e)))}})}e.s(["writeOpfsFile",0,i])},956134,e=>{"use strict";var t=e.i(520200);e.s(["buildSourceWaveformSummary",0,function({sourceKey:e,buffer:t,bucketSize:r=128}){let a=Math.max(1,Math.floor(r)),n=Math.max(1,Math.ceil(t.length/a)),i=function({buffer:e,buckets:t}){let r=e.numberOfChannels,a=Array.from({length:r},(t,r)=>e.getChannelData(r));return t.map(({bucketStart:e,bucketEnd:t})=>{let n=0;for(let i=0;i<r;i++){let r=a[i];for(let a=e;a<t;a++){let e=Math.abs(r[a]??0);e>n&&(n=e)}}return n})}({buffer:t,buckets:Array.from({length:n},(e,r)=>{let n=r*a,i=Math.min(t.length,n+a);return{bucketStart:n,bucketEnd:i}})});return{sourceKey:e,sampleRate:t.sampleRate,totalSamples:t.length,bucketSize:a,amplitudes:Float32Array.from(i)}},"buildWaveformSampleBuckets",0,function({clipLeftPx:e,clipRightPx:r,barCount:a,pixelsPerSecond:n,clipDurationSec:i,sourceStartSec:l,retime:o,sampleRate:s,maxSampleExclusive:u,barStepPx:c}){return Array.from({length:a},(a,f)=>{let m=e+f*c,d=Math.min(r,m+c),h=Math.max(0,Math.min(i,m/n)),p=Math.max(h,Math.min(i,d/n));return{bucketStart:Math.max(0,Math.floor((l+(0,t.getSourceTimeAtClipTime)({clipTime:h,retime:o}))*s)),bucketEnd:Math.min(u,Math.max(0,Math.ceil((l+(0,t.getSourceTimeAtClipTime)({clipTime:p,retime:o}))*s)))}})},"buildWaveformSourceKey",0,function({kind:e,id:t}){return`${e}:${t}`},"sampleSourceWaveformSummary",0,function({summary:e,buckets:t}){return t.map(({bucketStart:t,bucketEnd:r})=>{if(r<=t)return 0;let a=Math.max(0,Math.floor(t/e.bucketSize)),n=Math.min(e.amplitudes.length,Math.max(a+1,Math.ceil(r/e.bucketSize))),i=0;for(let t=a;t<n;t++){let r=e.amplitudes[t]??0;r>i&&(i=r)}return i})}])},308692,e=>{"use strict";let t=null,r=null,a=new Set;function n(e){for(let r of(t=e,a))r()}function i(){return t?.tier??"standard"}e.s(["byTier",0,function(e){return e[i()]},"hardwareInfo",0,function(){return t},"hardwareTier",0,i,"loadHardware",0,function(){return r||(r="u"<typeof fetch?Promise.resolve(null):fetch("/api/hardware").then(e=>e.ok?e.json():null).catch(()=>null).then(e=>(n(e),e))),r},"onHardware",0,function(e){return a.add(e),()=>a.delete(e)},"rememberHardware",0,n])},415304,e=>{"use strict";var t=e.i(308692),r=e.i(963144);let a={"video.decoders":{unit:"count",base:3,standard:6,pro:8,floor:2,what:"open video decoders (3 frame canvases each)"},"video.back":{unit:"bytes",base:0x4000000,standard:0xc000000,pro:0x10000000,floor:0,what:"frames kept for playing backwards, per decoder"},thumbnails:{unit:"bytes",base:0x2000000,standard:0x4000000,pro:0x8000000,floor:0,what:"filmstrip frames"},waveforms:{unit:"bytes",base:0x1000000,standard:0x4000000,pro:0x8000000,floor:0,what:"waveform peaks"},"audio.decoded":{unit:"bytes",base:0x8000000,standard:0x20000000,pro:0x40000000,floor:0,what:"whole decoded sound (retimed clips)"},"audio.prepared":{unit:"bytes",base:0x4000000,standard:0x10000000,pro:0x20000000,floor:0,what:"retimed clip sound"}},n={normal:1,background:.5,warning:.25,critical:0},i=new Set,l=new Map,o="normal",s=!1,u=0,c=0;function f(){return"normal"!==o?o:s?"background":"normal"}function m(e,r=(0,t.hardwareTier)(),i=f()){let l=a[e];return Math.max(l.floor,Math.floor(l[r]*n[i]))}function d(e){for(let t of i)try{t.shrink(e?a[t.name].floor:m(t.name))}catch{}u++,c=Date.now()}(0,r.onPressureLevel)(function(e){if("warning"===e||"critical"===e)o=e;else if("normal"===e)o="normal";else if("background"===e)s=!0;else{if("foreground"!==e)return;s=!1}"background"===e&&d(!1)}),(0,r.onMemoryPressure)(()=>d(!0)),(0,t.onHardware)(()=>d(!1));{let e=window;e.__studioMemory={...e.__studioMemory??{},table:function(){let e=new Map;for(let t of i)e.set(t.name,(e.get(t.name)??0)+t.used());return Object.keys(a).map(t=>({name:t,unit:a[t].unit,base:a[t].base,standard:a[t].standard,floor:a[t].floor,limit:m(t),used:e.get(t)??0,peak:l.get(t)??0,members:[...i].filter(e=>e.name===t).length}))},level:f,resetPeaks:function(){for(let e of(l.clear(),i))l.set(e.name,Math.max(l.get(e.name)??0,e.used()))},shrinks:()=>({shrinks:u,lastShrinkAt:c}),tier:e=>{let r=(0,t.hardwareInfo)();return(0,t.rememberHardware)({chip:r?.chip??"test",memoryGB:"base"===e?8:r?.memoryGB??16,cpuCores:r?.cpuCores??8,performanceCores:r?.performanceCores??null,gpuCores:r?.gpuCores??null,tier:e,tierFrom:"override"}),(0,t.hardwareTier)()}}}e.s(["budgetLimit",0,m,"joinBudget",0,function(e){return i.add(e),()=>i.delete(e)},"noteUse",0,function(e){let t=e.used(),r=m(e.name);t>r&&(e.shrink(r),u++);let a=e.used();a>(l.get(e.name)??0)&&l.set(e.name,a)}])},25661,e=>{"use strict";function t({audioContext:e,destination:r}){let a=e.createGain(),n=e.createDynamicsCompressor(),i=e.createGain();return n.threshold.value=-1,n.knee.value=0,n.ratio.value=20,n.attack.value=.001,n.release.value=.12,i.gain.value=.98,a.connect(n),n.connect(i),i.connect(r),{input:a}}async function r({audioBuffer:e}){if(.98>=function({audioBuffer:e}){let t=0;for(let r=0;r<e.numberOfChannels;r++){let a=e.getChannelData(r);for(let e=0;e<a.length;e++){let r=Math.abs(a[e]);r>t&&(t=r)}}return t}({audioBuffer:e}))return e;if(e.duration>=600)return!function({audioBuffer:e}){let t=Math.exp(-1/(.001*e.sampleRate)),r=Math.exp(-1/(.12*e.sampleRate)),n=Array.from({length:e.numberOfChannels},(t,r)=>e.getChannelData(r)),i=e.length,l=0;for(let e=0;e<i;e++){let a=0;for(let t of n){let r=Math.abs(t[e]);r>a&&(a=r)}let i=a>.8912509381337456?a/.8912509381337456:1,o=i>1?1-1/i**.95:0,s=(1-(l=o>l?t*l+(1-t)*o:r*l+(1-r)*o))*.98;for(let t of n)t[e]*=s}a({audioBuffer:e,maxPeak:.98})}({audioBuffer:e}),e;let n=new OfflineAudioContext(e.numberOfChannels,Math.max(1,e.length),e.sampleRate),i=n.createBufferSource();i.buffer=e;let{input:l}=t({audioContext:n,destination:n.destination});i.connect(l),i.start(0);let o=await n.startRendering();return a({audioBuffer:o,maxPeak:.98}),o}function a({audioBuffer:e,maxPeak:t}){for(let r=0;r<e.numberOfChannels;r++){let a=e.getChannelData(r);for(let e=0;e<a.length;e++)a[e]=Math.max(-t,Math.min(t,a[e]))}}e.s(["applyAudioMasteringToBuffer",0,r,"createAudioMasteringChain",0,t])},837270,e=>{"use strict";let t=["audio","video"];e.s(["getMediaTypeFromFile",0,({file:e})=>{let{type:t}=e;return t.startsWith("image/")?"image":t.startsWith("video/")?"video":t.startsWith("audio/")?"audio":null},"mediaSupportsAudio",0,function({media:e}){return!!e&&t.includes(e.type)}])},786419,e=>{"use strict";var t=e.i(835059),r=e.i(520200);function a({channelData:e,position:t}){if(t<=0)return e[0]??0;let r=Math.floor(t),n=Math.min(e.length-1,r+1);if(r>=e.length)return 0;let i=t-r;return e[r]*(1-i)+e[n]*i}async function n({audioContext:e,sourceBuffer:i,trimStart:l,clipDuration:o,retime:s,maintainPitch:u=!1}){let c=e.sampleRate,f=(0,t.clampRetimeRate)({rate:s?.rate??1});return u&&(0,r.getRetimeCurveTable)(s)||(0,t.shouldMaintainPitch)({rate:f,maintainPitch:u})&&Math.abs(f-1)>1e-6?function({audioContext:e,sourceBuffer:t,trimStart:n,clipDuration:i,retime:l,targetSampleRate:o}){let s=t.sampleRate,u=Math.max(1,Math.min(2,t.numberOfChannels)),c=s>64e3?4096:2048,f=c/2,m=c/4,d=Math.max(1,Math.ceil(i*s)),h=Array.from({length:u},(e,r)=>t.getChannelData(Math.min(r,t.numberOfChannels-1))),p=h[0].length,v=Math.floor(p/4),g=new Float32Array(v);for(let e=0;e<v;e++){let t=0;for(let r=0;r<4;r++)for(let a=0;a<u;a++)t+=h[a][4*e+r];g[e]=t/(4*u)}let y=new Float32Array(c);for(let e=0;e<c;e++)y[e]=.5-.5*Math.cos(2*Math.PI*e/c);let b=Array.from({length:u},()=>new Float32Array(d+c)),x=new Float32Array(d+c),w=c/2/4,M=-1;for(let e=0;e<d;e+=f){let t=(e+c/2)/s,a=Math.round((n+(0,r.getSourceTimeAtClipTime)({clipTime:t,retime:l,duration:i}))*s-c/2),o=a;if(M>=0){let e=Math.floor((M+f)/4),t=0,r=-1/0;for(let n=-m/4;n<=m/4;n++){let i=Math.floor(a/4)+n;if(i<0||i+w>=v||e<0||e+w>=v)continue;let l=0,o=1e-9;for(let t=0;t<w;t++){let r=g[i+t];l+=g[e+t]*r,o+=r*r}let s=l/Math.sqrt(o);s>r&&(r=s,t=n)}o=a+4*t}for(let t=0;t<u;t++){let r=h[t],a=b[t];for(let t=0;t<c;t++){let n=o+t;n>=0&&n<p&&(a[e+t]+=y[t]*r[n])}}for(let t=0;t<c;t++)x[e+t]+=y[t];M=o}for(let e=0;e<u;e++){let t=b[e];for(let e=0;e<d;e++)t[e]=x[e]>.001?t[e]/Math.max(x[e],.5):0}let k=Math.max(1,Math.ceil(i*o)),P=e.createBuffer(u,k,o);for(let e=0;e<u;e++){let t=P.getChannelData(e);if(o===s){t.set(b[e].subarray(0,k));continue}let r=s/o;for(let n=0;n<k;n++)t[n]=a({channelData:b[e],position:n*r})}return P}({audioContext:e,sourceBuffer:i,trimStart:l,clipDuration:o,retime:s,targetSampleRate:c}):function({audioContext:e,sourceBuffer:t,trimStart:n,clipDuration:i,targetSampleRate:l,retime:o}){let s=Math.max(1,Math.ceil(i*l)),u=Math.max(1,Math.min(2,t.numberOfChannels)),c=e.createBuffer(u,s,l);for(let e=0;e<u;e++){let u=t.getChannelData(Math.min(e,t.numberOfChannels-1)),f=c.getChannelData(e);for(let e=0;e<s;e++){let s=e/l,c=n+(0,r.getSourceTimeAtClipTime)({clipTime:s,retime:o,duration:i});f[e]=a({channelData:u,position:c*t.sampleRate})}}return c}({audioContext:e,sourceBuffer:i,trimStart:l,clipDuration:o,targetSampleRate:c,retime:s})}e.s(["renderRetimedBuffer",0,n])},803840,e=>{"use strict";var t=e.i(485589),r=e.i(212968);let a=[96e3,88200,64e3,48e3,44100,32e3,24e3,22050,16e3,12e3,11025,8e3,7350];function n(e){let t=()=>{let t=a.indexOf(e.sampleRate),r=e.numberOfChannels;return t<0||r<1||r>8?null:{profile:1,frequencyIndex:t,channelConfig:8===r?7:r}},r=e.description;if(!r)return t();let n=ArrayBuffer.isView(r)?new Uint8Array(r.buffer,r.byteOffset,r.byteLength):new Uint8Array(r);if(n.length<2)return t();let i=n[0]>>3,l=(7&n[0])<<1|n[1]>>7,o=n[1]>>3&15;if(31===i||l>=a.length)return t();if((5===i||29===i)&&(i=2),i<1||i>4)return null;if(0===o){let t=e.numberOfChannels;if(t<1||t>8)return null;o=8===t?7:t}return{profile:i-1,frequencyIndex:l,channelConfig:o}}let i=e=>e.length>7&&255===e[0]&&(246&e[1])==240;function l(){return"u"<typeof AudioDecoder&&"u">typeof OfflineAudioContext}class o extends r.CustomAudioDecoder{fields=null;context=null;queue=[];lead=null;static supports(e,t){return"aac"===e&&l()&&null!==n(t)}init(){this.fields=n(this.config),this.context=new OfflineAudioContext(Math.min(2,Math.max(1,this.config.numberOfChannels)),1,this.config.sampleRate)}async decode(e){let t=this.queue[this.queue.length-1]??this.lead;t&&Math.abs(e.timestamp-(t.timestamp+t.duration))>Math.max(t.duration,.001)/2&&(await this.run(),this.lead=null),this.queue.push(e),this.queue.length>=48&&await this.run()}async flush(){await this.run(),this.lead=null}close(){this.queue=[],this.lead=null,this.context=null}async run(){let e,r=this.queue,a=this.context,n=this.fields;if(0===r.length||!a||!n)return;this.queue=[];let l=this.lead?[this.lead]:[];this.lead=r[r.length-1];let o=function(e,t){let r=0;for(let t of e)r+=i(t)?t.length:t.length+7;let a=new Uint8Array(r),n=0;for(let r of e){if(!i(r)){let e=r.length+7;a[n]=255,a[n+1]=241,a[n+2]=t.profile<<6|t.frequencyIndex<<2|t.channelConfig>>2,a[n+3]=(3&t.channelConfig)<<6|e>>11,a[n+4]=e>>3&255,a[n+5]=(7&e)<<5|31,a[n+6]=252,n+=7}a.set(r,n),n+=r.length}return a.buffer}([...l,...r].map(e=>e.data),n);try{e=await new Promise((e,t)=>{a.decodeAudioData(o,e,t)})}catch{let e=Math.round(r.reduce((e,t)=>e+t.duration,0)*this.config.sampleRate);if(e>0){let a=Math.max(1,this.config.numberOfChannels);this.onSample(new t.AudioSample({data:new Float32Array(e*a),format:"f32-planar",numberOfChannels:a,sampleRate:this.config.sampleRate,timestamp:r[0].timestamp}))}return}let s=Math.round(e.length/(l.length+r.length)*l.length),u=e.length-s;if(u<=0)return;let c=e.numberOfChannels,f=new Float32Array(u*c);for(let t=0;t<c;t++)f.set(e.getChannelData(t).subarray(s),t*u);this.onSample(new t.AudioSample({data:f,format:"f32-planar",numberOfChannels:c,sampleRate:e.sampleRate,timestamp:r[0].timestamp}))}}let s=!1;l()&&(s=!0,(0,r.registerDecoder)(o)),e.s([])},109786,e=>{"use strict";async function t(e,t){let r=null,a=0,i=t.from;for await(let{buffer:l,timestamp:o}of e){if(!r){let e=l.sampleRate,n=Math.round((o-t.base)*e)/e;i=Math.min(n,t.from),r=t.context.createBuffer(Math.min(t.maxChannels,l.numberOfChannels),Math.ceil((t.to-i+1)*e),e),a=Math.round((n-i)*e)}let e=Math.min(l.length,r.length-a);if(e<=0)break;for(let t=0;t<r.numberOfChannels;t++){let i=2===r.numberOfChannels&&t<2?n(l,t):l.getChannelData(Math.min(t,l.numberOfChannels-1));r.copyToChannel(i.subarray(0,e),t,a)}a+=e}return r?{buffer:r,from:i,written:a}:null}async function r(e){for await(let{timestamp:t}of e)return t;return 0}let a=Math.SQRT1_2;function n(e,t){let r=i(e,t);if(1===r.length)return r[0][0];let a=new Float32Array(e.length);for(let[e,t]of r)for(let r=0;r<a.length;r++)a[r]+=t*e[r];return a}function i(e,t){let r=e.numberOfChannels;return 6!==r?[[e.getChannelData(Math.min(t,r-1)),1]]:[[e.getChannelData(t),1],[e.getChannelData(2),a],[e.getChannelData(4+t),a]]}e.s(["gatherChunks",0,t,"stereoChannel",0,n,"stereoSources",0,i,"trackBase",0,r])},233167,e=>{"use strict";e.s(["clipSampleSpan",0,function({startTime:e,duration:t},r){let a=Math.round(12e4*e),n=a+Math.round(12e4*t),i=Math.round(a*r/12e4);return{start:i,length:Math.max(0,Math.round(n*r/12e4)-i)}},"clipTimeAtSample",0,function(e,t,r,a){return Math.max(0,(e.start+r)/a-t)}])},86431,e=>{"use strict";let t=e=>"graphic"===e.type&&"ai.Composition"===e.definitionId,r=null,a=e=>[...e.overlay,e.main,...e.audio],n=e=>"audio"===e.type||"video"===e.type,i=e=>n(e)&&!0===e.solo;function l(e){let t=new Set;if(!e)return t;for(let r of a(e))i(r)&&t.add(r.id);return t}let o=new Set,s=null,u=null,c=null,f=o;function m(e,r){let n=new Map;for(let t of a(e))n.set(t.id,t.id);let i=(e,l,o)=>{if(!(o>4))for(let s of e){if(!t(s))continue;let e=r.find(e=>e.id===s.params.sceneId);if(e)for(let t of a(e.tracks))n.has(t.id)||n.set(t.id,l),i(t.elements,l,o+1)}};for(let t of a(e))i(t.elements,t.id,0);return n}let d=(e,t)=>e.get(t)??e.get(t.split("~")[0])??null,h=null,p=null,v=new Map;function g(e,t,r){let i=l(t);if(0===i.size)return o;let s=m(t,r),u=new Set;for(let t of a(e)){if(!n(t))continue;let e=d(s,t.id);e&&i.has(e)||u.add(t.id)}return u}e.s(["isSoloed",0,i,"isTrackSilent",0,function(e,t){return n(e)&&!0===e.muted||t.has(e.id)},"ownTrackOf",0,function(e){let t=r?.()??null;return t?.own?((t.own!==h||t.scenes!==p)&&(h=t.own,p=t.scenes,v=m(t.own,t.scenes)),d(v,e)??e):e},"resolve",0,g,"setSoloScope",0,function(e){r=e,s=null},"silencedBySolo",0,function(e){let t=r?.()??null,a=t?.own??e,n=t?.scenes??[];return e===s&&a===u&&n===c?f:(s=e,u=a,c=n,f=g(e,a,n))},"withSoloToggled",0,function(e,t,r=!1){let o=a(e).find(e=>e.id===t);if(!o||!n(o))return e;let s=l(e),u=new Set(r?s.has(t)&&1===s.size?[]:[t]:s);r||(u.has(t)?u.delete(t):u.add(t));let c=e=>{if(!n(e))return e;let t=i(e),r=u.has(e.id);if(t===r)return e;let{solo:a,...l}=e;return r?{...l,solo:!0}:l};return{...e,overlay:e.overlay.map(c),main:c(e.main),audio:e.audio.map(c)}}])},801909,e=>e.a(async(t,r)=>{try{var a=e.i(799153),n=e.i(939738),i=e.i(929908),l=e.i(221836),o=e.i(220476),s=e.i(520200),u=e.i(50179),c=e.i(86431),f=e.i(374451),m=e.i(240003),d=t([a,n,i,l,o,f]);[a,n,i,l,o,f]=d.then?(await d)():d;let M=/(голос|липсинк|озвуч|диктор|речь|voice|vocal|lipsync|lip-sync|narrat|speech|^vo[\s_.-])/i;function h(e){let t=e.params.voiceRole;return"yes"===t||"no"===t?t:"auto"}function p({element:e,mediaAsset:t}){let r=h(e);return"no"!==r&&!(0,u.readMixSettings)(e).duck&&(!!("yes"===r||M.test(e.name))||"video"===e.type||"audio"===e.type&&"upload"===e.sourceType&&t?.type==="video")}function v({element:e,mediaAsset:t}){return"audio"===e.type&&"library"===e.sourceType?{sourceKey:`library:${e.sourceUrl}`,audioUrl:e.sourceUrl}:t?{sourceKey:`media:${t.id}`,sourceFile:t.file}:null}function g({tracks:e,mediaAssets:t}){let r=new Map(t.map(e=>[e.id,e])),l=[],o=(0,c.silencedBySolo)(e);for(let t of[...e.overlay,e.main,...e.audio])if(!(0,c.isTrackSilent)(t,o))for(let e of t.elements){if(!(0,a.canElementHaveAudio)(e)||e.duration<=0||(0,i.isElementMuted)({element:e})||-40>=(0,i.getElementVolume)({element:e})&&!(0,i.hasAnimatedVolume)({element:e}))continue;let t=(0,a.hasMediaId)(e)?r.get(e.mediaId)??null:null;(0,n.doesElementHaveEnabledAudio)({element:e,mediaAsset:t})&&p({element:e,mediaAsset:t})&&l.push({element:e,mediaAsset:t})}return l}function y(e,t){let r=0;for(let a of e){if(t<a.start-.05)break;let e=0;t<a.start?e=-12*(t-(a.start-.05))/.05:t<=a.end?e=-12:t<a.end+.4&&(e=-12*(1-(t-a.end)/.4)),e<r&&(r=e)}return r}function b(e){let t=e.startTime+e.duration;return!!e.outer?.length||e.settings.fadeIn>0||e.settings.fadeOut>0||(0,i.hasAnimatedVolume)({element:e.element})||e.duckRanges.some(r=>r.start-.05<t&&r.end+.4>e.startTime)}function x(e,t){let r=(0,i.resolveEffectiveAudioGain)({element:e.element,trackMuted:e.trackMuted,localTime:t});if(0===r)return 0;let a=(0,u.fadeGainAt)(e.settings,t,e.duration),n=e.duckRanges.length?10**(y(e.duckRanges,e.startTime+t)/20):1;return r*a*n*function(e,t){if(!e?.length)return 1;let r=1;for(let a of e){let e=a.start/o.TICKS_PER_SECOND,n=a.duration/o.TICKS_PER_SECOND,l=Math.min(Math.max(t-e,0),n);r*=(0,u.fadeGainAt)({fadeIn:Math.min(u.FADE_MAX_SECONDS,a.fadeIn),fadeOut:Math.min(u.FADE_MAX_SECONDS,a.fadeOut),duck:!1},l,n),a.volume&&(r*=(0,i.dBToLinear)((0,f.resolveNumberAtTime)({baseValue:a.volume.base,animations:a.volume.animations,propertyPath:"volume",localTime:Math.round(l*o.TICKS_PER_SECOND)})))}return r}(e.outer,e.startTime+t)}function w(e,t,r){let a=Math.max(0,t),n=Math.max(a,Math.min(e.duration,r)),l=[a,n],s=(e,t,r)=>{let i=Math.max(a,e),o=Math.min(n,t);if(!(o<=i)){for(let e=i;e<o;e+=r)l.push(e);l.push(o)}},{fadeIn:u,fadeOut:c}=e.settings;for(let t of(u>0&&s(0,u,Math.max(.01,u/40)),c>0&&s(e.duration-c,e.duration,Math.max(.01,c/40)),e.duckRanges)){let r=t.start-e.startTime,a=t.end-e.startTime;s(r-.05,r,.01),s(a,a+.4,.04)}for(let t of((0,i.hasAnimatedVolume)({element:e.element})&&s(a,n,1/60),e.outer??[])){let r=t.start/o.TICKS_PER_SECOND-e.startTime,a=r+t.duration/o.TICKS_PER_SECOND;t.fadeIn>0&&s(r,r+t.fadeIn,Math.max(.01,t.fadeIn/40)),t.fadeOut>0&&s(a-t.fadeOut,a,Math.max(.01,t.fadeOut/40)),t.volume&&s(r,a,1/60)}l.sort((e,t)=>e-t);let f=[];for(let t of l)f.length&&t-f[f.length-1].localTime<1e-4||f.push({localTime:t,gain:x(e,t)});let m=[];for(let e=0;e<f.length;e++){let t=m[m.length-1],r=f[e],a=f[e+1];if(t&&a){let e=(r.localTime-t.localTime)/(a.localTime-t.localTime);if(1e-4>Math.abs(t.gain+(a.gain-t.gain)*e-r.gain))continue}m.push(r)}return m}e.s(["buildEnvelopeAutomation",0,w,"collectVoiceElements",0,g,"collectVoiceRanges",0,function({tracks:e,mediaAssets:t,speech:r}){let a=[];for(let{element:n,mediaAsset:i}of g({tracks:e,mediaAssets:t})){let e=n.startTime/o.TICKS_PER_SECOND,t=n.duration/o.TICKS_PER_SECOND,l=v({element:n,mediaAsset:i}),u=l&&r?r(l):null,c=n.retime?.mode==="curve";if(!u||c){a.push({start:e,end:e+t});continue}let f=n.trimStart/o.TICKS_PER_SECOND;for(let r of u){let i=(0,s.getClipTimeAtSourceTime)({sourceTime:r.start-f,retime:n.retime}),l=(0,s.getClipTimeAtSourceTime)({sourceTime:r.end-f,retime:n.retime}),o=Math.max(0,i),u=Math.min(t,l);u>o&&a.push({start:e+o,end:e+u})}}var n=a;let i=[...n].sort((e,t)=>e.start-t.start),l=[];for(let e of i){let t=l[l.length-1];t&&e.start-t.end<.5?t.end=Math.max(t.end,e.end):l.push({...e})}return l},"duckDbAt",0,y,"envelopeGainAt",0,x,"isEnvelopeDynamic",0,b,"isVoiceElement",0,p,"makeClipEnvelope",0,function({element:e,startTime:t,duration:r,voiceRanges:a,trackMuted:n}){let i=(0,u.readMixSettings)(e),l=(0,m.readOuterMix)(e.params);return{element:e,startTime:t,duration:r,settings:i,duckRanges:i.duck?a:[],trackMuted:n,...l.length?{outer:l}:{}}},"readVoiceRole",0,h,"renderEnvelopeGains",0,function(e,t,r,a=128){let n=new Float32Array(Math.max(0,t));if(t<=0)return n;let i=x(e,0);for(let l=0;l<t;l+=a){let o=Math.min(t,l+a),s=x(e,o/r),u=o-l;for(let e=l;e<o;e++)n[e]=i+(s-i)*(e-l)/u;i=s}return n},"scheduleEnvelopeOnGain",0,function({gain:e,env:t,contextTime:r,fromLocal:a,toLocal:n,now:i}){let l=Math.max(i,r);if(e.cancelScheduledValues(0),!b(t))return void e.setValueAtTime(x(t,a),l);let o=w(t,a,n);if(0===o.length)return;let s=l-r,u=x(t,a+Math.max(0,s));for(let t of(e.setValueAtTime(u,l),o)){let n=r+(t.localTime-a);n<=l||e.linearRampToValueAtTime(t.gain,n)}},"voiceSourceOf",0,v]),r()}catch(e){r(e)}},!1),44101,e=>{"use strict";let t=e=>e>0?20*Math.log10(e):-1/0,r=e=>e>0?-.691+10*Math.log10(e):-1/0,a=()=>new Promise(e=>setTimeout(e,0));async function n(e){for(;;){let t=e.next();if(t.done)return t.value;await a()}}function i({channels:e,sampleRate:a}){return n(function*(e,a){let n,i,l,o,s=e[0]?.length??0;if(0===s)return{lufs:-70,peakDb:-1/0};let[u,c]=(n=.7071752369554196,l=1+(i=Math.tan(1681.974450955533*Math.PI/a))/.7071752369554196+i*i,o={b0:(1.5848647011308556+1.2587209302325617*i/.7071752369554196+i*i)/l,b1:2*(i*i-1.5848647011308556)/l,b2:(1.5848647011308556-1.2587209302325617*i/.7071752369554196+i*i)/l,a1:2*(i*i-1)/l,a2:(1-i/.7071752369554196+i*i)/l},n=.5003270373238773,l=1+(i=Math.tan(38.13547087602444*Math.PI/a))/n+i*i,[o,{b0:1,b1:-2,b2:1,a1:2*(i*i-1)/l,a2:(1-i/n+i*i)/l}]),f=Math.round(.1*a),m=Math.ceil(s/f),d=new Float64Array(m),h=0,p=0,v=2*a;for(let t of e){let e=0,r=0,a=0,n=0,i=0,l=0,o=0,m=0;for(let g=0;g<s;g+=v){let y=Math.min(s,g+v);for(let s=g;s<y;s++){let v=t[s],g=v<0?-v:v;g>h&&(h=g);let y=u.b0*v+u.b1*e+u.b2*r-u.a1*a-u.a2*n;r=e,e=v,n=a,a=y;let b=c.b0*y+c.b1*i+c.b2*l-c.a1*o-c.a2*m;l=i,i=y,m=o,o=b,d[s/f|0]+=b*b,p+=b*b}yield}}let g=4*f,y=[];for(let e=0;e+4<=m;e++){let t=(d[e]+d[e+1]+d[e+2]+d[e+3])/g;y.push(t)}if(0===y.length){let e=r(p/s);return{lufs:Number.isFinite(e)?Math.max(-70,e):-70,peakDb:t(h)}}let b=y.filter(e=>r(e)>-70);if(0===b.length)return{lufs:-70,peakDb:t(h)};let x=r(b.reduce((e,t)=>e+t,0)/b.length)-10,w=b.filter(e=>r(e)>x),M=r(w.reduce((e,t)=>e+t,0)/w.length);return{lufs:Number.isFinite(M)?M:-70,peakDb:t(h)}}(e,a))}async function l({channels:e,sampleRate:t,targetLufs:r=-14,ceilingDb:n=-1.5}){let o=await i({channels:e,sampleRate:t});if(o.lufs<=-60)return{before:o,after:o,gainDb:0};let s=o,u=0;for(let l=0;l<3;l++){let l=Math.max(-40,Math.min(30-u,r-s.lufs));if(.1>Math.abs(l))break;var c=10**(l/20);if(1!==c)for(let t of e)for(let e=0;e<t.length;e++)t[e]*=c;u+=l,function({channels:e,sampleRate:t,ceilingDb:r=-1.5,lookaheadMs:a=3,releaseMs:n=80}){let i=e[0]?.length??0,l=10**(r/20),o=t=>{let r=0;for(let a of e){let e=a[t]<0?-a[t]:a[t];e>r&&(r=e)}return r>l?l/r:1},s=0;for(let e=0;e<i;e++)1>o(e)&&s++;if(0===s)return;let u=Math.max(1,Math.round(a/1e3*t)),c=2*u+2,f=new Int32Array(c),m=new Float32Array(c),d=0,h=0,p=new Float32Array(u),v=0,g=0,y=1-Math.exp(-1/(n/1e3*t)),b=1;for(let t=0;t<i;t++){let r=Math.min(i-1,t+u);for(;g<=r;){let e=o(g);for(;h>0&&m[(d+h-1)%c]>=e;)h--;let t=(d+h)%c;f[t]=g,m[t]=e,h++,g++}for(;h>0&&f[d]<t-u;)d=(d+1)%c,h--;let a=m[d],n=t%u;v+=a-(t>=u?p[n]:0),p[n]=a;let l=Math.min(v/Math.min(t+1,u),o(t));for(let r of(b=l<b?l:b+(l-b)*y,e))r[t]*=b}for(let t of e)for(let e=0;e<i;e++)t[e]>l?t[e]=l:t[e]<-l&&(t[e]=-l)}({channels:e,sampleRate:t,ceilingDb:n}),await a(),s=await i({channels:e,sampleRate:t})}return{before:o,after:s,gainDb:u}}e.s(["normalizeLoudness",0,l])},738774,e=>{"use strict";e.s(["detectSpeech",0,function(e){let{amplitudes:t,bucketSize:r,sampleRate:a}=e;if(!t.length||!a)return[];let n=r/a,i=Math.max(1,Math.round(.03/n)),l=i*n,o=new Float32Array(Math.ceil(t.length/i));for(let e=0;e<o.length;e++){let r=0,a=Math.min(t.length,(e+1)*i);for(let n=e*i;n<a;n++)t[n]>r&&(r=t[n]);o[e]=r>0?20*Math.log10(r):-120}let s=Float32Array.from(o).sort(),u=s[Math.floor(.95*s.length)]??-120;if(u<-60)return[];let c=Math.max(-50,u-26),f=[],m=-1;for(let e=0;e<=o.length;e++){let t=e<o.length&&o[e]>c;t&&m<0&&(m=e),!t&&m>=0&&(f.push({start:m*l,end:e*l}),m=-1)}let d=[];for(let e of f){let t=d[d.length-1];t&&e.start-t.end<.3?t.end=e.end:d.push({...e})}return d.filter(e=>e.end-e.start>=.08).map(e=>({start:e.start,end:e.end+.12}))}])},732750,e=>e.a(async(t,r)=>{try{e.s(["analyseSpeech",()=>l,"speechIfReady",()=>o]);var a=e.i(437560),n=e.i(738774),i=t([a]);[a]=i.then?(await i)():i;let s=new Map,u=new Map;function l(e){let t=s.get(e.sourceKey);if(void 0!==t)return Promise.resolve(t);let r=u.get(e.sourceKey);return r||(r=a.waveformCache.getSourceSummary(e).then(n.detectSpeech).catch(()=>null).then(t=>(s.set(e.sourceKey,t),u.delete(e.sourceKey),t)),u.set(e.sourceKey,r)),r}function o(e){let t=s.get(e.sourceKey);return void 0===t&&l(e),t}r()}catch(e){r(e)}},!1),972640,e=>e.a(async(t,r)=>{try{var a=e.i(445171),n=e.i(405645),i=e.i(221836),l=e.i(220476),o=t([a,n,i,l]);[a,n,i,l]=o.then?(await o)():o;let d={ll:1,lr:0,rl:0,rr:1};function s(e){let t="number"==typeof e&&Number.isFinite(e)?e:0;return Math.max(-100,Math.min(100,t))}function u(e){return s(e.params.pan)}function c(e){return(0,a.hasKeyframesForPath)({animations:e.animations,propertyPath:"pan"})}function f(e,t){let r=u(e);return c(e)?s((0,n.resolveAnimationPathValueAtTime)({animations:e.animations,propertyPath:"pan",localTime:Math.max(0,Math.round(t*l.TICKS_PER_SECOND)),fallbackValue:r})):r}function m(e,t){let r=s(e)/100,a=Math.abs(r);return t.ll=r<0?1-a/2:1-a,t.lr=r<0?a/2:0,t.rl=r>0?a/2:0,t.rr=r>0?1-a/2:1-a,t}e.s(["CENTRE",0,d,"PAN_MAX",0,100,"PAN_MIN",0,-100,"PAN_PATH",0,"pan","buildPanAutomation",0,function(e,t,r,a=1/30){let n=Math.max(0,t),i=Math.max(n,r),l=[];if(!c(e)){let t=u(e);return[{localTime:n,pan:t}]}for(let t=n;t<i;t+=a)l.push({localTime:t,pan:f(e,t)});l.push({localTime:i,pan:f(e,i)});let o=[];for(let e=0;e<l.length;e++){let t=o[o.length-1],r=l[e],a=l[e+1];if(t&&a){let e=(r.localTime-t.localTime)/(a.localTime-t.localTime);if(.05>Math.abs(t.pan+(a.pan-t.pan)*e-r.pan))continue}o.push(r)}return o},"hasAnimatedPan",0,c,"isPanned",0,function(e){return c(e)||0!==u(e)},"panMatrix",0,function(e){return 0===s(e)?d:m(e,{...d})},"readPan",0,u,"renderPanValues",0,function(e,t,r,a=128){if(!c(e)||t<=0)return null;let n=new Float32Array(t),i=f(e,0);for(let l=0;l<t;l+=a){let o=Math.min(t,l+a),s=f(e,o/r),u=o-l;for(let e=l;e<o;e++)n[e]=i+(s-i)*(e-l)/u;i=s}return n},"writePanMatrix",0,m]),r()}catch(e){r(e)}},!1),327866,e=>{"use strict";let t=(0,e.i(768834).create)()(e=>({urls:new Set,replacing:null,markMissing:t=>e(e=>e.urls.has(t)?e:{urls:new Set([...e.urls,t])}),markFound:t=>e(e=>e.urls.has(t)?{urls:new Set([...e.urls].filter(e=>e!==t))}:e),startReplace:t=>e({replacing:t})}));async function r(t){let{EditorCore:r}=await e.A(10854);return r.getInstance().media.getAssets().find(e=>e.librarySourceUrl===t)?.file??null}e.s(["libraryCopy",0,r,"useMissingLibrary",0,t])},659944,e=>{"use strict";let t,r=(e,t,r,a,n,i,l,o="linear",s={})=>({key:e,label:t,kind:"number",unit:r,min:a,max:n,default:i,step:l,scale:o,...s}),a=(e,t,a,n,i,l=.1,o={})=>r(e,t,"dB",a,n,i,l,"db",o),n=(e,t,a,n,i,l={})=>r(e,t,"Hz",a,n,i,1,"log",l),i=(e,t,a,n=0,i=100)=>r(e,t,"%",n,i,a,1),l=(e,t,r=0,a={})=>({key:e,label:t,kind:"toggle",unit:"",min:0,max:1,default:r,step:1,scale:"linear",snap:!0,...a}),o=(e,t,r,a=0,n={})=>({key:e,label:t,kind:"choice",unit:"",min:0,max:r.length-1,default:a,step:1,scale:"linear",snap:!0,options:r,...n}),s=[{value:"bell",label:"Bell"},{value:"lowshelf",label:"Low shelf"},{value:"highshelf",label:"High shelf"},{value:"highpass",label:"Low cut"},{value:"lowpass",label:"High cut"},{value:"notch",label:"Notch"}],u=(e,t)=>`b${e}.${t}`,c=[{id:"eq",name:"Equalizer",short:"EQ",reduces:!1,graph:"response",tail:!1,params:(t=[a("output","Output",-24,24,0)],[{on:0,type:3,freq:80,q:.71},{on:1,type:1,freq:120,q:.71},{on:1,type:0,freq:400,q:1},{on:0,type:0,freq:1e3,q:1},{on:1,type:0,freq:2500,q:1},{on:0,type:0,freq:6e3,q:1},{on:1,type:2,freq:8e3,q:.71},{on:0,type:4,freq:16e3,q:.71}].forEach((e,i)=>{let c=i+1;t.push(l(u(c,"on"),"On",e.on,{band:c}),o(u(c,"type"),"Type",s,e.type,{band:c}),n(u(c,"freq"),"Frequency",20,2e4,e.freq,{band:c}),a(u(c,"gain"),"Gain",-24,24,0,.1,{band:c}),r(u(c,"q"),"Q","",.1,18,e.q,.01,"log",{band:c}),r(u(c,"slope"),"Slope","dB/oct",12,24,12,12,"linear",{band:c,snap:!0}))}),t)},{id:"compressor",name:"Compressor",short:"Comp",reduces:!0,graph:"curve",tail:!1,params:[a("threshold","Threshold",-60,0,-18),r("ratio","Compression ratio",":1",1,20,3,.1,"log"),a("knee","Knee",0,24,6,.5),r("attack","Attack","ms",.1,300,10,.1,"log"),r("release","Release","ms",5,3e3,120,1,"log"),a("makeup","Makeup",-12,24,0),l("autoMakeup","Auto makeup"),r("lookahead","Lookahead","ms",0,10,0,.1),o("detector","Detector",[{value:"peak",label:"Peak"},{value:"rms",label:"RMS"}]),n("scLowCut","Sidechain low cut",20,500,20),i("link","Stereo link",100),i("mix","Mix",100)]},{id:"gate",name:"Gate / Expander",short:"Gate",reduces:!0,graph:"curve",tail:!1,params:[a("threshold","Threshold",-80,0,-45),a("range","Range",-80,0,-40),r("ratio","Expansion ratio",":1",1,20,20,.1,"log"),r("attack","Attack","ms",.05,100,1,.05,"log"),r("hold","Hold","ms",0,2e3,50,1),r("release","Release","ms",5,4e3,150,1,"log"),a("hysteresis","Hysteresis",0,12,3,.5),n("scLowCut","Sidechain low cut",20,2e3,20),n("scHighCut","Sidechain high cut",200,2e4,2e4),r("lookahead","Lookahead","ms",0,10,0,.1)]},{id:"deesser",name:"De-esser",short:"De-ess",reduces:!0,graph:"response",tail:!1,params:[n("freq","Frequency",3e3,12e3,6500),a("threshold","Threshold",-60,0,-30),a("range","Range",0,24,8,.5),o("mode","Mode",[{value:"split",label:"Split band"},{value:"wide",label:"Wide band"}]),l("listen","Listen",0,{transient:!0})]},{id:"limiter",name:"Limiter",short:"Lim",reduces:!0,graph:null,tail:!1,params:[a("gain","Gain",-12,24,0),a("ceiling","Ceiling",-12,0,-1),r("release","Release","ms",10,1e3,60,1,"log")]},{id:"saturation",name:"Saturator",short:"Sat",reduces:!1,graph:null,tail:!1,params:[a("drive","Drive",0,36,6),o("type","Type",[{value:"soft",label:"Soft"},{value:"tube",label:"Tube"},{value:"tape",label:"Tape"}]),i("tone","Tone",0,-100,100),i("mix","Mix",100),a("output","Output",-24,12,0)]},{id:"width",name:"Stereo width",short:"Width",reduces:!1,graph:null,tail:!1,params:[i("width","Width",100,0,200),r("monoBelow","Mono below","Hz",0,500,0,5),r("balance","Balance","",-100,100,0,1)]},{id:"delay",name:"Delay",short:"Delay",reduces:!1,graph:null,tail:!0,params:[r("time","Time","ms",1,2e3,250,1,"log"),i("feedback","Feedback",30,0,95),l("pingPong","Ping-pong"),n("lowCut","Low cut",20,2e3,100),n("highCut","High cut",500,2e4,6e3),i("mix","Mix",25)]},{id:"reverb",name:"Reverb",short:"Rev",reduces:!1,graph:null,tail:!0,params:[r("preDelay","Pre-delay","ms",0,250,20,1),r("decay","Decay","s",.2,20,1.8,.1,"log"),i("size","Size",60),i("damping","Damping",40),n("lowCut","Low cut",20,1e3,120),n("highCut","High cut",1e3,2e4,9e3),i("mix","Mix",20)]}];c.map(e=>e.id);let f=new Map(c.map(e=>[e.id,e])),m=new Map(c.map(e=>[e.id,new Map(e.params.map(e=>[e.key,e]))])),d=(e,t,r)=>Math.min(r,Math.max(t,e)),h=e=>Math.round(1e3*e)/1e3;function p(e,t){let r;if("choice"===e.kind){let a=e.options??[];return(r="string"==typeof t?a.findIndex(e=>e.value===t):"number"==typeof t?Math.round(t):-1)>=0&&r<a.length?r:void 0}if("boolean"==typeof t)r=+!!t;else if("number"==typeof t)r=t;else{if(!("string"==typeof t&&""!==t.trim()&&Number.isFinite(Number(t))))return;r=Number(t)}if(Number.isFinite(r))return"toggle"===e.kind?+(r>.5):(r=d(r,e.min,e.max),e.snap?d(e.min+Math.round((r-e.min)/e.step)*e.step,e.min,e.max):h(r))}function v(e,t){let r=p(e,t);if(void 0!==r)return"choice"===e.kind?e.options?.[r]?.value:r}e.s(["EQ_BANDS",0,8,"EQ_BAND_TYPES",0,s,"PROCESSORS",0,c,"RATIO_INFINITE",0,20,"cleanParams",0,function(e,t){let r={};if(!t||"object"!=typeof t)return r;for(let a of f.get(e)?.params??[]){if(a.transient||!(a.key in t))continue;let e=v(a,t[a.key]);void 0!==e&&(r[a.key]=e)}return r},"defaultParams",0,function(e){let t={};for(let r of f.get(e)?.params??[])r.transient||(t[r.key]="choice"===r.kind?r.options?.[r.default]?.value??"":r.default);return t},"eqBandParams",0,e=>(f.get("eq")?.params??[]).filter(t=>t.band===e),"eqKey",0,u,"isProcessor",0,e=>"string"==typeof e&&f.has(e),"kernelValue",0,p,"paramAt",0,function(e,t){let r=d(t,0,1),a="log"===e.scale&&e.min>0?e.min*(e.max/e.min)**r:e.min+r*(e.max-e.min);return h(d(e.min+Math.round((a-e.min)/e.step)*e.step,e.min,e.max))},"paramOf",0,(e,t)=>m.get(e)?.get(t)??null,"paramPosition",0,function(e,t){let r=d(t,e.min,e.max);return e.max===e.min?0:"log"===e.scale&&e.min>0?Math.log(r/e.min)/Math.log(e.max/e.min):(r-e.min)/(e.max-e.min)},"processorOf",0,e=>f.get(e)??null,"resolveParams",0,function(e,t){let r={};for(let a of f.get(e)?.params??[]){let e=!a.transient&&t&&a.key in t?p(a,t[a.key]):void 0;r[a.key]=e??a.default}return r},"storedValue",0,v])},668682,e=>{"use strict";var t=e.i(659944);let r="master",a=Object.freeze({}),n=Object.freeze({inserts:Object.freeze([])}),i=(e,t,r)=>Math.min(r,Math.max(t,e)),l=e=>"number"==typeof e&&Number.isFinite(e),o=e=>Math.round(100*e)/100,s=e=>Math.round(10*e)/10,u=(e,t)=>e===t||JSON.stringify(e??null)===JSON.stringify(t??null),c=e=>[...e.overlay,e.main,...e.audio],f=e=>!!e&&("audio"===e.type||"video"===e.type),m=e=>e<=-60?0:10**(e/20),d=(e,t)=>{for(let r=1;;r++)if(!t.has(`${e}-${r}`))return`${e}-${r}`};function h(e){if(!Array.isArray(e))return[];let r=[],a=new Set;for(let n of e){if(r.length>=8)break;if(!n||"object"!=typeof n)continue;let{id:e,type:i,on:l,params:o}=n;if(!(0,t.isProcessor)(i))continue;let s="string"==typeof e?e.trim().slice(0,64):"";(!s||a.has(s))&&(s=d(i,a)),a.add(s);let u=(0,t.cleanParams)(i,o);r.push(!1===l?{id:s,type:i,on:!1,params:u}:{id:s,type:i,params:u})}return r}let p=e=>!e||void 0===e.gainDb&&void 0===e.pan&&!e.inserts?.length&&!e.sends?.length&&void 0===e.out;function v(e){if(!e||"object"!=typeof e)return a;let t={},n=l(e.gainDb)?i(o(e.gainDb),-60,12):0;0!==n&&(t.gainDb=n);let u=l(e.pan)?i(Math.round(e.pan),-100,100):0;0!==u&&(t.pan=u);let c=h(e.inserts);c.length&&(t.inserts=c);let f=function(e){if(!Array.isArray(e))return[];let t=[];for(let a of e){if(!a||"object"!=typeof a)continue;let{bus:e,db:n,pre:o}=a;if("string"!=typeof e||!e||e===r)continue;let u={bus:e,db:l(n)?i(s(n),-60,12):-12};!0===o&&(u.pre=!0);let c=t.findIndex(t=>t.bus===e);c>=0?t[c]=u:t.length<8&&t.push(u)}return t}(e.sends);return f.length&&(t.sends=f),"string"==typeof e.out&&e.out&&e.out!==r&&(t.out=e.out),p(t)?a:t}let g=["reverb","delay","group"],y={reverb:"Reverb",delay:"Delay",group:"Bus"},b=(e,r)=>Object.freeze({id:e,name:y[r],kind:r,gainDb:0,inserts:[{id:`${e}-1`,type:r,params:{...(0,t.defaultParams)(r),mix:100}}]}),x=Object.freeze([b("bus-reverb","reverb"),b("bus-delay","delay")]),w=e=>x.find(t=>t.id===e)??null,M=e=>null!==w(e);function k(e){if(!e||"object"!=typeof e||"string"!=typeof e.id||!e.id.trim()||e.id===r)return null;let t=e.id.trim().slice(0,64),a=w(t),n=a?a.kind:g.includes(e.kind)?e.kind:"group",s={id:t,name:"string"==typeof e.name&&e.name.trim()?e.name.trim().slice(0,40):a?.name??y[n],kind:n,gainDb:l(e.gainDb)?i(o(e.gainDb),-60,12):0,inserts:h(e.inserts)},u=l(e.pan)?i(Math.round(e.pan),-100,100):0;return 0!==u&&(s.pan=u),!0===e.muted&&(s.muted=!0),s}function P(e){if(!Array.isArray(e))return[];let t=[],r=0;for(let a of e){let e=k(a);if(!e||t.some(t=>t.id===e.id))continue;let n=w(e.id);if(n){u(e,n)||t.push(e);continue}r>=8-x.length||(r++,t.push(e))}return t}let S=new WeakMap;function E(e){if(!f(e))return a;let t=e.mix;if(!t||"object"!=typeof t)return a;let r=S.get(t);return r||(r=v(t),S.set(t,r)),r}let _=(e,t)=>e?c(e).find(e=>e.id===t)??null:null,A=(e,t)=>E(_(e,t)),T=new WeakMap,C=Object.freeze([]);function I(e){let t=e?.main?.master?.inserts;if(!t||!Array.isArray(t)||0===t.length)return C;let r=T.get(t);return r||(r=h(t),T.set(t,r)),r}let D=new WeakMap;function L(e){let t=e?.main?.master?.buses;if(!t||!Array.isArray(t)||0===t.length)return x;let r=D.get(t);if(!r){let e=P(t);r=[...x.map(t=>e.find(e=>e.id===t.id)??t),...e.filter(e=>!M(e.id))],D.set(t,r)}return r}let R=(e,t)=>L(e).find(e=>e.id===t)??null;function F(e,t){return t===r?"master":R(e,t)?"bus":f(_(e,t))?"track":null}function O(e,t){if(t===r)return I(e);let a=R(e,t);return a?a.inserts:A(e,t).inserts??C}function N(e){if(!e)return!1;if(I(e).length>0)return!0;for(let t of c(e))if(!p(E(t)))return!0;return!1}function z(e,t,r){return function(e,t,r){if(e.main.id===t){let t=r(e.main);return t===e.main?e:{...e,main:t}}let a=e.overlay.findIndex(e=>e.id===t);if(a>=0){let t=e.overlay[a];if(!f(t))return e;let n=r(t);if(n===t)return e;let i=[...e.overlay];return i[a]=n,{...e,overlay:i}}let n=e.audio.findIndex(e=>e.id===t);if(n<0)return e;let i=r(e.audio[n]);if(i===e.audio[n])return e;let l=[...e.audio];return l[n]=i,{...e,audio:l}}(e,t,e=>{let t=E(e),a=v("function"==typeof r?r(t):{...t,...r});if(u(t,a))return e;let{mix:n,...i}=e;return p(a)?i:{...i,mix:a}})}function q(e,t){let r=e.main.master,a=h(r?.inserts),n=P(r?.buses),i=void 0!==t.inserts?h(t.inserts):a,o=void 0!==t.buses?P(t.buses):n;if(u(i,a)&&u(o,n))return e;let s=r?.gainDb,c=r?.ceilingDb,f={gainDb:l(s)?s:0};l(c)&&(f.ceilingDb=c),i.length&&(f.inserts=i),o.length&&(f.buses=o);let{master:m,...d}=e.main,p=0===f.gainDb&&void 0===f.ceilingDb&&!i.length&&!o.length;return{...e,main:p?d:{...d,master:f}}}function B(e,t,a){let n=h(a);if(u(n,O(e,t)))return e;if(t===r)return q(e,{inserts:n});let i=R(e,t);return i?W(e,{...i,inserts:n}):z(e,t,{inserts:n})}function H(e){let t=new Set;if(!e)return t;for(let r of c(e))for(let e of E(r).inserts??[])t.add(e.id);for(let r of I(e))t.add(r.id);for(let r of L(e))for(let e of r.inserts)t.add(e.id);return t}function U(e,r,a){return(0,t.isProcessor)(r)?{id:d(r,H(e)),type:r,params:{...(0,t.defaultParams)(r),...(0,t.cleanParams)(r,a)}}:null}function W(e,t){let r=k(t);if(!r)return e;let a=L(e),n=a.findIndex(e=>e.id===r.id);return n<0&&a.length>=8||n>=0&&u(a[n],r)?e:q(e,{buses:n>=0?a.map((e,t)=>t===n?r:e):[...a,r]})}let G=new WeakMap;function $(e){if(!e||0===e.length)return n;let r=G.get(e);return r||(r={inserts:h(e).map(e=>({id:e.id,type:e.type,on:!1!==e.on,params:(0,t.resolveParams)(e.type,e.params)}))},G.set(e,r)),r}let K=new WeakMap;e.s(["MASTER_STRIP",0,r,"MAX_BUSES",0,8,"MAX_INSERTS",0,8,"NO_CHAIN",0,n,"SEND_DB_MIN",0,-60,"STRIP_DB_MAX",0,12,"STRIP_DB_MIN",0,-60,"busOf",0,R,"busesOf",0,L,"cleanBuses",0,P,"cleanInserts",0,h,"copiedInserts",0,function(e,t){let r=H(e);return h(t).map(e=>{let t=d(e.type,r);return r.add(t),{...e,id:t,params:{...e.params}}})},"findTrack",0,_,"hasMixState",0,N,"insertOf",0,(e,t,r)=>O(e,t).find(e=>e.id===r)??null,"insertsOf",0,O,"isDefaultBus",0,M,"isEmptyMix",0,p,"kernelPatch",0,function(e,r){let a={};for(let[n,i]of Object.entries(r)){let r=(0,t.paramOf)(e,n),l=r?(0,t.kernelValue)(r,i):void 0;void 0!==l&&(a[n]=l)}return a},"masterInsertsOf",0,I,"mixOf",0,E,"mixStateKey",0,function(e,t=e=>!0===e.muted){let r=[],a=new Set;for(let n of c(e)){if(!f(n)||t(n))continue;let e=E(n);if(!p(e))for(let t of(r.push([n.id,e]),e.out&&a.add(e.out),e.sends??[]))a.add(t.bus)}let n=I(e);return 0===r.length&&0===n.length?"":JSON.stringify({strips:r,buses:L(e).filter(e=>a.has(e.id)).map(e=>e.muted?[e.id,"muted"]:e),master:n})},"movedInsert",0,function(e,t,r,a){let n=O(e,t),l=n.findIndex(e=>e.id===r);if(l<0||!Number.isFinite(a))return e;let o=i(Math.round(a),0,n.length-1);if(o===l)return e;let s=n.filter(e=>e.id!==r);return s.splice(o,0,n[l]),B(e,t,s)},"newBus",0,function(e,t="group",r){let a=L(e);if(a.length>=8||!g.includes(t))return null;let n=new Set(a.map(e=>e.id));for(let t of e?c(e):[])n.add(t.id);let i=1;for(;n.has(`bus-${i}`);)i++;let l=`bus-${i}`,o=a.filter(e=>e.kind===t).length+1,s="group"===t?null:U(e,t,{mix:100});return{id:l,name:r?.trim()||`${y[t]} ${o}`,kind:t,gainDb:0,inserts:s?[s]:[]}},"newInsert",0,U,"resolveMix",0,function(e){let t=K.get(e);if(t)return t;let a=L(e),n=new Set(a.map(e=>e.id)),i=new Set,l=new Map;for(let t of c(e)){let e=E(t);if(p(e))continue;let a=e.gainDb??0,o=(e.sends??[]).filter(e=>n.has(e.bus)).map(e=>({bus:e.bus,db:e.db,gain:m(e.db),pre:!0===e.pre})),s=e.out&&n.has(e.out)?e.out:r;for(let e of(s!==r&&i.add(s),o))i.add(e.bus);l.set(t.id,{id:t.id,gainDb:a,gain:m(a),pan:e.pan??0,chain:$(e.inserts),sends:o,out:s})}let o=a.map(e=>({id:e.id,name:e.name,kind:e.kind,gainDb:e.gainDb,gain:m(e.gainDb),pan:e.pan??0,muted:!0===e.muted,chain:$(e.inserts),used:i.has(e.id)})),s={active:N(e),strips:l,buses:o,master:$(I(e))};return K.set(e,s),s},"stripKind",0,F,"stripOf",0,(e,t)=>e.strips.get(t)??{id:t,gainDb:0,gain:1,pan:0,chain:n,sends:[],out:r},"trackMixOf",0,A,"withBus",0,W,"withInsert",0,function(e,r,a,n){if(!(0,t.isProcessor)(a?.type)||!F(e,r))return e;let l=O(e,r);if(l.length>=8)return e;let o=H(e),s={...a,id:a.id&&!o.has(a.id)?a.id:d(a.type,o)},u=void 0!==n&&Number.isFinite(n)?i(Math.round(n),0,l.length):l.length;return B(e,r,[...l.slice(0,u),s,...l.slice(u)])},"withInsertOn",0,function(e,t,r,a){let n=O(e,t);return n.some(e=>e.id===r)?B(e,t,n.map(e=>{if(e.id!==r)return e;let{on:t,...n}=e;return a?n:{...n,on:!1}})):e},"withInsertParams",0,function(e,r,a,n){let i=O(e,r);return i.some(e=>e.id===a)?B(e,r,i.map(e=>e.id===a?{...e,params:{...e.params,...(0,t.cleanParams)(e.type,n)}}:e)):e},"withInserts",0,B,"withSend",0,function(e,t,r,a){return null===a||R(e,r)?z(e,t,e=>{let t=e.sends??[],n=t.find(e=>e.bus===r);if(null===a)return{...e,sends:t.filter(e=>e.bus!==r)};let i={bus:r,db:a.db??n?.db??-12,pre:a.pre??n?.pre};return{...e,sends:n?t.map(e=>e.bus===r?i:e):[...t,i]}}):e},"withTrackMix",0,z,"withoutBus",0,function(e,t){let r=L(e);if(!r.some(e=>e.id===t))return e;let a=q(e,{buses:r.filter(e=>e.id!==t)});if(M(t))return a;for(let e of c(a)){let r=E(e);(r.out===t||r.sends?.some(e=>e.bus===t))&&(a=z(a,e.id,{out:r.out===t?void 0:r.out,sends:(r.sends??[]).filter(e=>e.bus!==t)}))}return a},"withoutInsert",0,function(e,t,r){let a=O(e,t);return a.some(e=>e.id===r)?B(e,t,a.filter(e=>e.id!==r)):e}])},753240,857756,e=>{"use strict";e.s(["chainCore",0,function(e){var t=["eq","compressor","gate","deesser","limiter","saturation","width","delay","reverb"],r=20/Math.LN10,a=Math.LN10/20;function n(e){for(var r=0;r<t.length;r++)if(t[r]===e)return!0;return!1}function i(e,t,r){if(!e)return r;var a=e[t];return"number"==typeof a&&a==a&&a!==1/0&&a!==-1/0?a:r}function l(e,t,r){return e<t?t:e>r?r:e}function o(e){return e>1e-10?Math.log(e)*r:-200}function s(e){return Math.exp(e*a)}function u(e,t){var r=e*t/1e3;return r>0?Math.exp(-1/r):0}function c(e){return Math.max(1,Math.round(.01*e))}function f(e){var t=new Float64Array(4);return t[0]=e,t[1]=e,t}function m(e,t,r){if(e[1]=t,e[0]===t){e[3]=0;return}e[2]=(t-e[0])/r,e[3]=r}function d(e,t){e[0]=t,e[1]=t,e[3]=0}function h(e,t,r,a,n,i,o){if(e<0){i[o]=1,i[o+1]=0,i[o+2]=0,i[o+3]=0,i[o+4]=0;return}var s,u=2*Math.PI*l(t,1,.49*n)/n,c=Math.cos(u),f=Math.sin(u)/(2*(a>.01?a:.01)),m=Math.pow(10,r/40),d=1,h=0,p=0,v=1,g=0,y=0;0===e?(d=1+f*m,h=-2*c,p=1-f*m,v=1+f/m,g=-2*c,y=1-f/m):1===e?(s=2*Math.sqrt(m)*f,d=m*(m+1-(m-1)*c+s),h=2*m*(m-1-(m+1)*c),p=m*(m+1-(m-1)*c-s),v=m+1+(m-1)*c+s,g=-2*(m-1+(m+1)*c),y=m+1+(m-1)*c-s):2===e?(s=2*Math.sqrt(m)*f,d=m*(m+1+(m-1)*c+s),h=-2*m*(m-1+(m+1)*c),p=m*(m+1+(m-1)*c-s),v=m+1-(m-1)*c+s,g=2*(m-1-(m+1)*c),y=m+1-(m-1)*c-s):(3===e?(d=(1+c)/2,h=-(1+c),p=(1+c)/2):4===e?(d=(1-c)/2,h=1-c,p=(1-c)/2):(d=1,h=-2*c,p=1),v=1+f,g=-2*c,y=1-f),i[o]=d/v,i[o+1]=h/v,i[o+2]=p/v,i[o+3]=g/v,i[o+4]=y/v}function p(e,t,r,a){var n=2*Math.PI*r/a,i=Math.cos(n),l=Math.sin(n),o=Math.cos(2*n),s=Math.sin(2*n),u=e[t]+e[t+1]*i+e[t+2]*o,c=-(e[t+1]*l+e[t+2]*s),f=1+e[t+3]*i+e[t+4]*o,m=-(e[t+3]*l+e[t+4]*s),d=u*u+c*c;return d>1e-30?10*Math.log10(d/(f*f+m*m)):-300}function v(){var e=new Float64Array(16);return e[0]=1,e[5]=1,{c:e,s:new Float64Array(4)}}var g=new Float64Array(5);function y(e,t,r,a,n,i,l,o){h(t,r,a,n,i,g,0);for(var s=e.c,u=!1,c=0;c<5;c++)s[5+c]=g[c],s[c]!==g[c]&&(u=!0);if(o||!u){for(var f=0;f<5;f++)s[f]=s[5+f],s[10+f]=0;s[15]=0;return}for(var m=0;m<5;m++)s[10+m]=(s[5+m]-s[m])/l;s[15]=l}function b(e){var t;return 0===e.c[15]&&1===(t=e.c)[0]&&0===t[1]&&0===t[2]&&0===t[3]&&0===t[4]}function x(e,t,r,a){var n=e[0]*a+t[r];return t[r]=e[1]*a-e[3]*n+t[r+1]+1e-20-1e-20,t[r+1]=e[2]*a-e[4]*n,n}function w(e,t,r){var a=i(e,"b"+t+".on",0)>.5,n=Math.round(i(e,"b"+t+".type",0)),l=i(e,"b"+t+".freq",1e3),o=i(e,"b"+t+".gain",0),s=i(e,"b"+t+".q",.71),u=i(e,"b"+t+".slope",12)>=18?24:12;if(r[0]=-1,r[4]=-1,a){if(0===n||1===n||2===n){if(0===o)return;r[0]=n,r[1]=l,r[2]=o,r[3]=s;return}if(5===n){r[0]=5,r[1]=l,r[2]=0,r[3]=s;return}(3===n||4===n)&&(r[0]=n,r[1]=l,r[2]=0,24===u?(r[3]=.541196100146197,r[4]=n,r[5]=l,r[6]=0,r[7]=s/.7071067811865476*1.3065629648763766):r[3]=s)}}function M(e,t,r,a){var n=e-t;if(a>0&&2*n>-a&&2*n<a){var i=n+a/2;return(r-1)*i*i/(2*a)}return n>0?(r-1)*n:0}function k(e){return e>=20?0:1/(e>1?e:1)}function P(e){var t=i(e,"makeup",0);return .5>i(e,"autoMakeup",0)?t:t-.5*M(0,i(e,"threshold",-18),k(i(e,"ratio",3)),i(e,"knee",6))}function S(e,t){return Math.round(l(i(e,"lookahead",0),0,10)*t/1e3)}function E(e,t,r,a){if(e>=t)return 0;if(a>=20)return r;var n=(e-t)*(a-1);return n>r?n:r}function _(e){return Math.max(1,Math.round(5*e/1e3))+12}function A(e,t){var r=l(i(e,"time",250),1,2e3)/1e3,a=l(i(e,"feedback",30),0,95)/100;return Math.round(Math.min(r*((a>.001?Math.ceil(Math.log(.001)/Math.log(a)):1)+1),60)*t)}var T=[142,107,379,277],C=[.75,.75,.625,.625],I=[672,4453,1800,3720,908,4217,2656,3163];function D(e,t){return Math.round((l(i(e,"decay",1.8),.1,30)+l(i(e,"preDelay",20),0,250)/1e3)*t)}function L(t,r,p){if(!n(t)||!(r>0))return null;var g=p||{};return"eq"===t?function(e,t){for(var r=c(e),a=[],n=0;n<16;n++)a.push(v());var l=f(s(i(t,"output",0))),o=new Float64Array(8),u={};function h(t){for(var n=1;n<=8;n++){w(u,n,o);for(var c=0;c<2;c++){var f=4*c;y(a[(n-1)*2+c],o[f],o[f+1],o[f+2],o[f+3],e,r,t)}}var h=s(i(u,"output",0));t?d(l,h):m(l,h,r)}for(var p in t)u[p]=t[p];return h(!0),{type:"eq",latency:0,tail:0,set:function(e){for(var t in e)"number"==typeof e[t]&&(u[t]=e[t]);h(!1)},process:function(e,t,r,n){for(var i=0;i<a.length;i++)b(a[i])||function(e,t,r,a,n){for(var i,l,o=e.c,s=e.s,u=o[0],c=o[1],f=o[2],m=o[3],d=o[4],h=o[15],p=s[0],v=s[1],g=s[2],y=s[3],b=a;b<n;b++)h>0&&(0==--h?(u=o[5],c=o[6],f=o[7],m=o[8],d=o[9]):(u+=o[10],c+=o[11],f+=o[12],m+=o[13],d+=o[14])),l=u*(i=t[b])+p,p=c*i-m*l+v+1e-20-1e-20,v=f*i-d*l,t[b]=l,l=u*(i=r[b])+g,g=c*i-m*l+y+1e-20-1e-20,y=f*i-d*l,r[b]=l;o[0]=u,o[1]=c,o[2]=f,o[3]=m,o[4]=d,o[15]=h,s[0]=p,s[1]=v,s[2]=g,s[3]=y}(a[i],e,t,r,n);if(0!==l[3]||1!==l[0]){for(var o=l[0],s=l[3],u=r;u<n;u++)s>0&&(o=0==--s?l[1]:o+l[2]),e[u]*=o,t[u]*=o;l[0]=o,l[3]=s}},reduction:function(){return 0},level:function(){return-1/0},reset:function(){for(var e=0;e<a.length;e++){var t=a[e].s;t[0]=t[1]=t[2]=t[3]=0}}}}(r,g):"compressor"===t?function(e,t){var r,a=c(e),n=Math.round(10*e/1e3)+1,p=new Float32Array(n),v=new Float32Array(n),g=0,y={},b=-18,w=1,E=6,_=0,A=0,T=!1,C=1-Math.exp(-1/(.025*e)),I=1,D=!1,L=new Float64Array(5),R=new Float64Array(4),F=0,O=0,N=0,z=0,q=f(0),B=f(1),H=0,U=-1/0;function W(t){b=i(y,"threshold",-18),w=k(i(y,"ratio",3)),E=Math.max(0,i(y,"knee",6)),_=u(Math.max(.01,i(y,"attack",10)),e),A=u(Math.max(1,i(y,"release",120)),e),T=1===Math.round(i(y,"detector",0)),I=l(i(y,"link",100),0,100)/100;var n=i(y,"scLowCut",20);(D=n>20.5)&&h(3,n,0,.7071067811865476,e,L,0);var o=s(P(y)),c=l(i(y,"mix",100),0,100)/100;t?(d(q,o),d(B,c)):(m(q,o,a),m(B,c,a)),r&&(r.latency=S(y,e))}for(var G in r={type:"compressor",latency:0,tail:0,set:function(e){for(var t in e)"number"==typeof e[t]&&(y[t]=e[t]);W(!1)},process:function(e,t,a,i){for(var l=r.latency,u=q[0],c=q[3],f=B[0],m=B[3],d=I>=.999,h=a;h<i;h++){var y,k,P,S,W=e[h],G=t[h],$=W,K=G;if(D&&($=x(L,R,0,$),K=x(L,R,2,K)),T?(F+=($*$-F)*C+1e-20-1e-20,O+=(K*K-O)*C+1e-20-1e-20,y=Math.sqrt(F),k=Math.sqrt(O)):(y=$<0?-$:$,k=K<0?-K:K),d){var V=o(y>k?y:k);V>U&&(U=V);var Y=M(V,b,w,E);(N=Y<N?_*N+(1-_)*Y:A*N+(1-A)*Y)>-1e-9&&(N=0),z=N,S=P=0===N?1:s(N)}else{var j=y>k?y:k,X=y+(j-y)*I,Z=k+(j-k)*I,J=o(X),Q=o(Z);J>U&&(U=J),Q>U&&(U=Q);var ee=M(J,b,w,E),et=M(Q,b,w,E);(N=ee<N?_*N+(1-_)*ee:A*N+(1-A)*ee)>-1e-9&&(N=0),(z=et<z?_*z+(1-_)*et:A*z+(1-A)*et)>-1e-9&&(z=0),P=0===N?1:s(N),S=0===z?1:s(z)}N<H&&(H=N),z<H&&(H=z),c>0&&(u=0==--c?q[1]:u+q[2]),m>0&&(f=0==--m?B[1]:f+B[2]);var er=W,ea=G;if(l>0){var en=g-l;en<0&&(en+=n),p[g]=W,v[g]=G,er=p[en],ea=v[en],++g===n&&(g=0)}var ei=1===f?P*u:1-f+f*P*u,el=1===f?S*u:1-f+f*S*u;e[h]=1===ei?er:er*ei,t[h]=1===el?ea:ea*el}q[0]=u,q[3]=c,B[0]=f,B[3]=m},reduction:function(){var e=H;return H=0,e},level:function(){var e=U;return U=-1/0,e<=-200?-1/0:e},reset:function(){p.fill(0),v.fill(0),g=0,R.fill(0),F=O=0,N=z=0,H=0,U=-1/0}},t)y[G]=t[G];return W(!0),r}(r,g):"gate"===t?function(e,t){var r,a=Math.round(10*e/1e3)+1,n=new Float32Array(a),l=new Float32Array(a),c=0,f={},m=-45,d=-40,p=20,v=3,g=0,y=0,b=0,w=!1,M=!1,k=new Float64Array(5),P=new Float64Array(5),_=new Float64Array(8),A=Math.exp(-1/(.005*e)),T=0,C=!1,I=0,D=0,L=0,R=-1/0;function F(){m=i(f,"threshold",-45),d=Math.min(0,i(f,"range",-40)),p=Math.max(1,i(f,"ratio",20)),v=Math.max(0,i(f,"hysteresis",3)),g=u(Math.max(.01,i(f,"attack",1)),e),y=u(Math.max(1,i(f,"release",150)),e),b=Math.round(Math.max(0,i(f,"hold",50))*e/1e3);var t=i(f,"scLowCut",20),a=i(f,"scHighCut",2e4);w=t>20.5,M=a<19999.5&&a<.49*e,w&&h(3,t,0,.7071067811865476,e,k,0),M&&h(4,a,0,.7071067811865476,e,P,0),r&&(r.latency=S(f,e))}for(var O in r={type:"gate",latency:0,tail:0,set:function(e){for(var t in e)"number"==typeof e[t]&&(f[t]=e[t]);F()},process:function(e,t,i,u){for(var f=r.latency,h=i;h<u;h++){var S=e[h],F=t[h],O=S,N=F;w&&(O=x(k,_,0,O),N=x(k,_,2,N)),M&&(O=x(P,_,4,O),N=x(P,_,6,N));var z=O<0?-O:O,q=N<0?-N:N;q>z&&(z=q);var B=o(T=z>T?z:T*A+1e-20-1e-20);B>R&&(R=B),B>=m?(C=!0,I=b):C&&B<m-v&&(I>0?I--:C=!1);var H=C?0:p>=20?d:E(B,m,d,p);(D=H>D?g*D+(1-g)*H:y*D+(1-y)*H)>-1e-9&&(D=0),D<L&&(L=D);var U=S,W=F;if(f>0){var G=c-f;G<0&&(G+=a),n[c]=S,l[c]=F,U=n[G],W=l[G],++c===a&&(c=0)}if(0===D)e[h]=U,t[h]=W;else{var $=s(D);e[h]=U*$,t[h]=W*$}}},reduction:function(){var e=L;return L=D,e},level:function(){var e=R;return R=-1/0,e<=-200?-1/0:e},reset:function(){n.fill(0),l.fill(0),c=0,_.fill(0),T=0,C=!1,I=0,D=0,L=0,R=-1/0}},t)f[O]=t[O];return F(),r}(r,g):"deesser"===t?function(e,t){var r={},a=new Float64Array(5),n=new Float64Array(5),u=new Float64Array(8),c=-30,f=8,m=!1,d=!1,p=Math.exp(-1/(5e-4*e)),v=Math.exp(-1/(.04*e)),g=0,y=0,b=-1/0;function w(){var t=l(i(r,"freq",6500),1e3,.45*e);h(3,t,0,.7071067811865476,e,a,0),h(4,t,0,.7071067811865476,e,n,0),c=i(r,"threshold",-30),f=Math.max(0,i(r,"range",8)),m=1===Math.round(i(r,"mode",0)),d=i(r,"listen",0)>.5}for(var M in t)r[M]=t[M];return w(),{type:"deesser",latency:0,tail:0,set:function(e){for(var t in e)"number"==typeof e[t]&&(r[t]=e[t]);w()},process:function(e,t,r,i){for(var l=r;l<i;l++){var h=e[l],w=t[l],M=x(a,u,0,h),k=x(a,u,2,w),P=M<0?-M:M,S=k<0?-k:k;S>P&&(P=S);var E=o(g=P>g?p*g+(1-p)*P:v*g+(1-v)*P+1e-20-1e-20);E>b&&(b=E);var _=c-E;if(_>0&&(_=0),_<-f&&(_=-f),_<y&&(y=_),d){e[l]=M,t[l]=k;continue}var A=x(n,u,4,h),T=x(n,u,6,w);if(0!==_){var C=s(_);m?(e[l]=h*C,t[l]=w*C):(e[l]=A+(h-A)*C,t[l]=T+(w-T)*C)}}},reduction:function(){var e=y;return y=0,e},level:function(){var e=b;return b=-1/0,e<=-200?-1/0:e},reset:function(){u.fill(0),g=0,y=0,b=-1/0}}}(r,g):"limiter"===t?function(t,r){var a=c(t),n=_(t),u={},h=-1,p=60,v=e.makeLimiter(t,2,h,5,p),g=f(1),y=new Float32Array(n),b=new Float32Array(n),x=0,w=new Float32Array(n),M=new Float32Array(n),k=[new Float32Array(0),new Float32Array(0)],P=1;function S(r){var o=l(i(u,"ceiling",-1),-24,0),c=l(i(u,"release",60),1,5e3),f=s(i(u,"gain",0));if(r?d(g,f):m(g,f,a),o!==h||c!==p){h=o,p=c,v=e.makeLimiter(t,2,h,5,p);for(var k=0;k<n;k++){var P=x+k;P>=n&&(P-=n),w[k]=y[P],M[k]=b[P]}var S=[w,M];v.process(S,S,0,n,0)}}for(var E in r)u[E]=r[E];return h=NaN,S(!0),{type:"limiter",latency:n,tail:0,set:function(e){for(var t in e)"number"==typeof e[t]&&(u[t]=e[t]);S(!1)},process:function(e,t,r,a){k[0]=e,k[1]=t;for(var i=r;i<a;){for(var l=a-i<n?a:i+n,o=g[0],s=g[3],u=0,c=i;c<l;c++){s>0&&(o=0==--s?g[1]:o+g[2]);var f=1===o?e[c]:e[c]*o,m=1===o?t[c]:t[c]*o;e[c]=f,t[c]=m,w[u]=y[x],M[u]=b[x],y[x]=f,b[x]=m,++x===n&&(x=0),u++}g[0]=o,g[3]=s,v.process(k,k,i,l,i);for(var d=0;d<u;d++){var h=w[d]<0?-w[d]:w[d],p=M[d]<0?-M[d]:M[d];if(h>1e-4&&h>=p){var S=e[i+d]/w[d];S<P&&(P=S)}else if(p>1e-4){var E=t[i+d]/M[d];E<P&&(P=E)}}i=l}},reduction:function(){var e=P;return P=1,e>=1?0:o(e>0?e:1e-10)},level:function(){return-1/0},reset:function(){v.reset(),y.fill(0),b.fill(0),x=0,P=1}}}(r,g):"saturation"===t?function(t,r){var n=c(t),o=e.interpolator(4,24),u=function(e){var t=new Float64Array(96);t[48]=1;for(var r=1;r<4;r++)for(var a=e[r-1],n=0;n<24;n++)t[4*n+r]=a[23-n];return t}(o),h=o[0],p=o[1],v=o[2],g={},y=0,b=f(1),x=f(1),w=f(0),M=f(1),k=f(1),P=new Float64Array(48),S=new Float64Array(48),E=0,_=new Float64Array(256),A=new Float64Array(256),T=0,C=new Float32Array(24),I=new Float32Array(24),D=0,L=Math.exp(-2*Math.PI*1e3/t),R=Math.exp(-2*Math.PI*10/t),F=0,O=0,N=0,z=0,q=0,B=0;function H(e){y=Math.round(i(g,"type",0));var t=s(l(i(g,"drive",6),0,48)),r=1/Math.sqrt(t),a=l(i(g,"tone",0),-100,100)/100,o=l(i(g,"mix",100),0,100)/100,u=s(i(g,"output",0));e?(d(b,t),d(x,r),d(w,a),d(M,o),d(k,u)):(m(b,t,n),m(x,r,n),m(w,a,n),m(M,o,n),m(k,u,n))}function U(e){return 1===y?e>=0?Math.tanh(1.25*e)/1.25:Math.tanh(.8*e)/.8:2===y?e/Math.sqrt(1+e*e):Math.tanh(e)}function W(e,t,r){e[E]=r,e[E+24]=r;var a=E+1;24===a&&(a=0);for(var n=0,i=0,l=0,o=0;o<24;o++){var s=e[a+o];n+=s*h[o],i+=s*p[o],l+=s*v[o]}var c=T;t[c]=U(e[a+12-1]),t[c+128]=t[c],t[c+1]=U(n),t[c+1+128]=t[c+1],t[c+2]=U(i),t[c+2+128]=t[c+2],t[c+3]=U(l),t[c+3+128]=t[c+3];for(var f=c+128,m=t[f-48],d=0;d<24;d++){var g=f-4*d;m+=u[4*d+1]*t[g-1]+u[4*d+2]*t[g-2]+u[4*d+3]*t[g-3]}return m/4}for(var G in r)g[G]=r[G];return H(!0),{type:"saturation",latency:24,tail:0,set:function(e){for(var t in e)"number"==typeof e[t]&&(g[t]=e[t]);H(!1)},process:function(e,t,r,n){for(var i=r;i<n;i++){b[3]>0&&(b[3]--,b[0]=0===b[3]?b[1]:b[0]+b[2]),x[3]>0&&(x[3]--,x[0]=0===x[3]?x[1]:x[0]+x[2]),w[3]>0&&(w[3]--,w[0]=0===w[3]?w[1]:w[0]+w[2]),M[3]>0&&(M[3]--,M[0]=0===M[3]?M[1]:M[0]+M[2]),k[3]>0&&(k[3]--,k[0]=0===k[3]?k[1]:k[0]+k[2]);var l=e[i],o=t[i],s=b[0],u=W(P,_,l*s),c=W(S,A,o*s);if(24==++E&&(E=0),(T+=4)>=128&&(T=0),u*=x[0],c*=x[0],1===y){var f=u-N+R*z;N=u,z=f+1e-20-1e-20,u=f;var m=c-q+R*B;q=c,B=m+1e-20-1e-20,c=m}var d=w[0];if(F=u+L*(F-u)+1e-20-1e-20,O=c+L*(O-c)+1e-20-1e-20,0!==d){var h=Math.exp(6*d*a),p=1/h;u=F*p+(u-F)*h,c=O*p+(c-O)*h}var v=C[D],g=I[D];C[D]=l,I[D]=o,24==++D&&(D=0);var H=M[0],U=k[0];e[i]=0===H?v:(v+(u-v)*H)*U,t[i]=0===H?g:(g+(c-g)*H)*U}},reduction:function(){return 0},level:function(){return-1/0},reset:function(){P.fill(0),S.fill(0),_.fill(0),A.fill(0),C.fill(0),I.fill(0),E=0,T=0,D=0,F=O=N=z=q=B=0}}}(r,g):"width"===t?function(e,t){var r=c(e),a={},n=f(1),o=f(0),s=v();function u(t){var u=l(i(a,"width",100),0,200)/100,c=l(i(a,"balance",0),-100,100)/100,f=i(a,"monoBelow",0);y(s,f>0?3:-1,f>0?f:100,0,.7071067811865476,e,r,t),t?(d(n,u),d(o,c)):(m(n,u,r),m(o,c,r))}for(var h in t)a[h]=t[h];return u(!0),{type:"width",latency:0,tail:0,set:function(e){for(var t in e)"number"==typeof e[t]&&(a[t]=e[t]);u(!1)},process:function(e,t,r,a){var i=!b(s);if(i||0!==n[3]||1!==n[0]||0!==o[3]||0!==o[0]){for(var l=s.c,u=s.s,c=l[0],f=l[1],m=l[2],d=l[3],h=l[4],p=l[15],v=u[0],g=u[1],y=r;y<a;y++){n[3]>0&&(n[3]--,n[0]=0===n[3]?n[1]:n[0]+n[2]),o[3]>0&&(o[3]--,o[0]=0===o[3]?o[1]:o[0]+o[2]);var x=e[y],w=t[y],M=(x+w)*.5,k=(x-w)*.5;if(i){p>0&&(0==--p?(c=l[5],f=l[6],m=l[7],d=l[8],h=l[9]):(c+=l[10],f+=l[11],m+=l[12],d+=l[13],h+=l[14]));var P=c*k+v;v=f*k-d*P+g+1e-20-1e-20,g=m*k-h*P,k=P}k*=n[0];var S=o[0],E=S>0?1-S:1,_=S<0?1+S:1;e[y]=(M+k)*E,t[y]=(M-k)*_}i&&(l[0]=c,l[1]=f,l[2]=m,l[3]=d,l[4]=h,l[15]=p,u[0]=v,u[1]=g)}},reduction:function(){return 0},level:function(){return-1/0},reset:function(){s.s.fill(0)}}}(r,g):"delay"===t?function(e,t){var r,a=c(e),n=Math.max(1,Math.round(.05*e)),o=Math.ceil(2.05*e)+4,s=new Float32Array(o),u=new Float32Array(o),h=0,p={},v=f(1),g=f(.3),y=f(.25),b=!1,x=0,w=0,M=0,k=0,P=0,S=0,E=0,_=0;function T(t){var o=l(i(p,"time",250),1,2e3)*e/1e3,s=l(i(p,"feedback",30),0,95)/100,u=l(i(p,"mix",25),0,100)/100;b=i(p,"pingPong",0)>.5,x=Math.exp(-2*Math.PI*l(i(p,"lowCut",100),1,.45*e)/e),w=Math.exp(-2*Math.PI*l(i(p,"highCut",6e3),20,.45*e)/e),t?(d(v,o),d(g,s),d(y,u)):(m(v,o,n),m(g,s,a),m(y,u,a)),r&&(r.tail=A(p,e))}function C(e,t){for(var r=h-t;r<0;)r+=o;var a=Math.floor(r),n=r-a,i=a+1;return i===o&&(i=0),e[a]+(e[i]-e[a])*n}for(var I in r={type:"delay",latency:0,tail:0,set:function(e){for(var t in e)"number"==typeof e[t]&&(p[t]=e[t]);T(!1)},process:function(e,t,r,a){for(var n=r;n<a;n++){v[3]>0&&(v[3]--,v[0]=0===v[3]?v[1]:v[0]+v[2]),g[3]>0&&(g[3]--,g[0]=0===g[3]?g[1]:g[0]+g[2]),y[3]>0&&(y[3]--,y[0]=0===y[3]?y[1]:y[0]+y[2]);var i=v[0],l=C(s,i),c=C(u,i),f=x*(k+l-M);M=l,k=f+1e-20-1e-20;var m=x*(S+c-P);P=c,S=m+1e-20-1e-20;var d=E=f+w*(E-f)+1e-20-1e-20,p=_=m+w*(_-m)+1e-20-1e-20,A=g[0],T=e[n],I=t[n];b?(s[h]=(T+I)*.5+A*p,u[h]=A*d):(s[h]=T+A*d,u[h]=I+A*p),++h===o&&(h=0);var D=y[0];0!==D&&(e[n]=T+(d-T)*D,t[n]=I+(p-I)*D)}},reduction:function(){return 0},level:function(){return-1/0},reset:function(){s.fill(0),u.fill(0),h=0,M=k=P=S=E=_=0}},t)p[I]=t[I];return T(!0),r.tail=A(p,e),r}(r,g):function(e,t){var r,a=c(e),n=e/29761;function o(e){return new Float32Array(Math.ceil(e*n*1.5)+2*Math.ceil(16*n)+4)}for(var s=new Float32Array(Math.ceil(.25*e)+2),u=0,h=0,p=[],v=new Int32Array(4),g=new Int32Array(4),y=0;y<4;y++)p.push(o(T[y]));for(var b=[],x=new Int32Array(8),w=new Int32Array(8),M=0;M<8;M++)b.push(o(I[M]));var k=[266,2974,1913,1996,1990,187,1066],P=[353,3627,1228,2673,2111,335,121],S=new Int32Array(7),E=new Int32Array(7),_={},A=.5,L=.3,R=16*n,F=0,O=2*Math.PI*.9/e,N=Math.max(1,Math.round(10*e)),z=0,q=0,B=0,H=0,U=0,W=0,G=0,$=0,K=f(.2);function V(t){for(var o=.5+l(i(_,"size",60),0,100)/100,s=0;s<4;s++)v[s]=Math.max(1,Math.round(T[s]*n*o));for(var u=0;u<8;u++)x[u]=Math.max(1,Math.round(I[u]*n*o));for(var c=0;c<7;c++)S[c]=Math.max(0,Math.round(k[c]*n*o)),E[c]=Math.max(0,Math.round(P[c]*n*o));h=Math.round(l(i(_,"preDelay",20),0,250)*e/1e3),A=Math.min(.9995,Math.pow(10,-(21589*o/29761*3)/(4*l(i(_,"decay",1.8),.1,30)))),L=l(i(_,"damping",40),0,100)/100*.9,q=Math.exp(-2*Math.PI*l(i(_,"lowCut",120),1,.45*e)/e),B=Math.exp(-2*Math.PI*l(i(_,"highCut",9e3),20,.45*e)/e);var f=l(i(_,"mix",20),0,100)/100;t?d(K,f):m(K,f,a),r&&(r.tail=D(_,e))}function Y(e,t){for(var r=b[e],a=w[e]-1-t;a<0;)a+=r.length;return r[a]}for(var j in r={type:"reverb",latency:0,tail:0,set:function(e){for(var t in e)"number"==typeof e[t]&&(_[t]=e[t]);V(!1)},process:function(e,t,r,a){for(var n=r;n<a;n++){K[3]>0&&(K[3]--,K[0]=0===K[3]?K[1]:K[0]+K[2]);var i=e[n],l=t[n],o=(i+l)*.5;s[u]=o;var c=u-h;c<0&&(c+=s.length);var f=s[c];++u===s.length&&(u=0);var m=q*(U+f-H);H=f,U=m+1e-20-1e-20;for(var d=W=m+B*(W-m)+1e-20-1e-20,y=0;y<4;y++){var M=p[y],k=M.length,P=g[y]-v[y];P<0&&(P+=k);var _=M[P],T=C[y],I=d+T*_;M[g[y]]=I,d=_-T*I,g[y]++,g[y]===k&&(g[y]=0)}var D=Y(3,x[3]-1),V=Y(7,x[7]-1);++z>=N&&(z-=N);for(var j=R*Math.sin(F=O*z),X=R*Math.cos(F),Z=0;Z<2;Z++){for(var J,Q=4*Z,ee=d+A*(0===Z?V:D),et=b[Q],er=et.length,ea=x[Q]+(0===Z?j:X),en=w[Q]-ea;en<0;)en+=er;var ei=Math.floor(en),el=en-ei,eo=ei+1;eo===er&&(eo=0);var es=et[ei]+(et[eo]-et[ei])*el,eu=ee-.7*es;et[w[Q]]=eu+1e-20-1e-20;var ec=es+.7*eu;w[Q]++,w[Q]===er&&(w[Q]=0);var ef=b[Q+1],em=ef.length,ed=w[Q+1]-x[Q+1];ed<0&&(ed+=em);var eh=ef[ed];ef[w[Q+1]]=ec,w[Q+1]++,w[Q+1]===em&&(w[Q+1]=0);var ep=(0===Z?G=eh+L*(G-eh)+1e-20-1e-20:$=eh+L*($-eh)+1e-20-1e-20)*A,ev=b[Q+2],eg=ev.length,ey=w[Q+2]-x[Q+2];ey<0&&(ey+=eg);var eb=ev[ey],ex=ep+.5*eb;ev[w[Q+2]]=ex+1e-20-1e-20;var ew=eb-.5*ex;w[Q+2]++,w[Q+2]===eg&&(w[Q+2]=0);var eM=b[Q+3];eM[w[Q+3]]=ew,w[Q+3]++,w[Q+3]===eM.length&&(w[Q+3]=0)}var ek=.6*(Y(5,S[0])+Y(5,S[1])-Y(6,S[2])+Y(7,S[3])-Y(1,S[4])-Y(2,S[5])-Y(3,S[6])),eP=.6*(Y(1,E[0])+Y(1,E[1])-Y(2,E[2])+Y(3,E[3])-Y(5,E[4])-Y(6,E[5])-Y(7,E[6])),eS=K[0];0!==eS&&(e[n]=i+(ek-i)*eS,t[n]=l+(eP-l)*eS)}},reduction:function(){return 0},level:function(){return-1/0},reset:function(){s.fill(0);for(var e=0;e<4;e++)p[e].fill(0);for(var t=0;t<8;t++)b[t].fill(0);u=0,g.fill(0),w.fill(0),H=U=W=G=$=0,F=0,z=0},clock:function(e){var t=Math.round(e)%N;z=t<0?t+N:t}},t)_[j]=t[j];return V(!0),r.tail=D(_,e),r}(r,g)}return e||(t=[]),{types:t,spectrumBins:1024,makeProcessor:L,makeChain:function(e,t){for(var r=c(e),a=Math.max(1,Math.round(r/2)),n=0,i=[],l=null,o=1,s=0,u=0,f=new Float32Array(256),m=new Float32Array(256),d=0,h=0,p=0,v=0,g=0,y=0,b=null,x=!1,w=new Float32Array(2048),M=0,k=0,P=new Float64Array(2048),S=new Float64Array(2048),E=new Float64Array(2048),A=0;A<2048;A++)E[A]=.5-.5*Math.cos(2*Math.PI*A/2048);function T(t,r){for(var a=t&&t.inserts?t.inserts:[],n=function(t,r){for(var a=[],n=t&&t.inserts?t.inserts:[],i=0;i<n.length;i++){var l=n[i],o=function(e,t,r){for(var a=0;a<e.length;a++)if(e[a].id===t&&e[a].type===r&&!e[a].leaving)return e[a];return null}(r,l.id,l.type);if(o){o.processor.set(l.params),a.push(o);continue}var s=L(l.type,e,l.params);s&&a.push(function(t,r){var a,n=(a=t.type,("compressor"===a||"gate"===a?Math.round(10*e/1e3):"limiter"===a?_(e):24*("saturation"===a))+1),i=!1!==t.on;return{id:t.id,type:t.type,on:i,running:i,processor:r,ringL:new Float32Array(n),ringR:new Float32Array(n),ringAt:0,amount:+!!i,dir:0,leaving:!1}}(l,s))}return a}(t,i.concat(l||[])),o=0;o<n.length;o++){for(var u,c,f=!0,m=0;m<a.length;m++)a[m].id===n[o].id&&(f=!1!==a[m].on);r?(n[o].on=f,n[o].running=f,n[o].amount=+!!f,n[o].dir=0):(u=n[o],c=f,(u.on!==c||0!==u.dir)&&(u.on=c,c?(u.running||(!function(e){e.processor.reset();var t=e.processor.latency;if(!(t<=0)){for(var r=e.ringL.length,a=new Float32Array(t),n=new Float32Array(t),i=0;i<t;i++){var l=e.ringAt-t+i;l<0&&(l+=r),a[i]=e.ringL[l],n[i]=e.ringR[l]}e.processor.process(a,n,0,t)}}(u),u.running=!0),u.dir=1):u.dir=-1))}if(r){i=n;return}for(var d=[],h=0;h<i.length;h++)i[h].leaving||d.push(i[h]);for(var p=!1,v=0;v<n.length;v++)!C(d,n[v])&&n[v].processor.latency>0&&(p=!0);for(var g=0;g<d.length;g++)!C(n,d[g])&&d[g].processor.latency>0&&(p=!0);if(null===l&&!p&&function(e,t){for(var r=0,a=0;a<t.length;a++){for(var n=-1,i=0;i<e.length;i++)e[i]===t[a]&&(n=i);if(!(n<0)){if(n<r)return!1;r=n}}return!0}(d,n)){for(var y=[],b=0,x=0;x<i.length;x++){for(var w=i[x],M=!1,k=0;k<n.length;k++)n[k]===w&&(M=!0);if(M){for(;b<n.length&&n[b]!==w;)C(i,n[b])||I(n[b],y),b++;y.push(w),b++}else!w.leaving&&(w.leaving=!0,w.running&&(w.dir=-1)),w.running&&y.push(w)}for(;b<n.length;)C(i,n[b])||I(n[b],y),b++;i=y;return}l=n,s=-1}function C(e,t){for(var r=0;r<e.length;r++)if(e[r]===t)return!0;return!1}function I(e,t){e.on&&(e.amount=0,e.dir=1,e.running=!0),t.push(e)}function D(){for(var e=l||i,t=[],r=0;r<e.length;r++)e[r].leaving||t.push(e[r]);return t}function R(){for(var e=D(),t=0,r=0;r<e.length;r++)t+=e[r].processor.latency;return t}function F(e,t,r,a,n,i,l,o){for(var s=e.processor.latency,u=e.ringL,c=e.ringR,f=u.length,m=e.ringAt,d=a;d<n;d++){u[m]=t[d],c[m]=r[d];var h=m-s;h<0&&(h+=f);var p=u[h],v=c[h];++m===f&&(m=0),null!==i&&null!==l?(i[o+d-a]=p,l[o+d-a]=v):(t[d]=p,r[d]=v)}e.ringAt=m}function O(e,t,r,a){for(var n=M,i=r;i<a;i++)w[n]=(e[i]+t[i])*.5,2048==++n&&(n=0);M=n,k+=a-r}function N(e,t,a,n,l){var o=null!==b;o&&""===b&&!x&&O(t,a,n,l);for(var s=0;s<e.length;s++){var u=e[s];o&&!x&&b===u.id&&O(t,a,n,l),function e(t,a,n,i,l){if(0===t.dir){if(t.running){var o=t.ringL,s=t.ringR,u=o.length;if(u>1){for(var c=t.ringAt,d=i;d<l;d++)o[c]=a[d],s[c]=n[d],++c===u&&(c=0);t.ringAt=c}t.processor.process(a,n,i,l)}else F(t,a,n,i,l,null,null,0);return}for(var h=1/r,p=i;p<l&&0!==t.dir;){var v=l-p<256?l:p+256;F(t,a,n,p,v,f,m,0),t.processor.process(a,n,p,v);for(var g=t.amount,y=t.dir,b=p;b<v;b++){0!==y&&((g+=y*h)>=1?(g=1,y=0):g<=0&&(g=0,y=0));var x=f[b-p],w=m[b-p];a[b]=x+(a[b]-x)*g,n[b]=w+(n[b]-w)*g}t.amount=g,t.dir=y,p=v,0===y&&0===g&&(t.running=!1)}p<l&&e(t,a,n,p,l)}(u,t,a,n,l),o&&x&&b===u.id&&O(t,a,n,l)}o&&""===b&&x&&O(t,a,n,l);for(var c=!1,d=0;d<e.length;d++)e[d].leaving&&!e[d].running&&(c=!0);if(c&&e===i){for(var h=[],p=0;p<i.length;p++)i[p].leaving&&!i[p].running||h.push(i[p]);i=h}}function z(e,t,r,n){for(var i=1/a,c=o,f=s,m=r;m<n;m++){if(f>0&&u>0){u--,e[m]=0,t[m]=0;continue}0!==f&&((c+=f*i)<=1e-12?(c=0,f<0&&null===l&&(f=0)):c>=1&&(c=1,f=0)),1!==c&&(e[m]*=c,t[m]*=c)}o=c,s=f}function q(e,t){for(var r=n+t,a=0;a<e.length;a++){var i=e[a].processor;i.clock&&i.clock(r)}}return T(t,!0),{latency:R,tail:function(){for(var e=D(),t=0,r=0;r<e.length;r++)e[r].on&&(t+=e[r].processor.tail);return t},process:function(e,t,r,c){for(var f=r;f<c;){if(null!==l){var m=Math.ceil(o*a-1e-9),b=m>0&&c-f>m?f+m:c;if(o>0)0===s&&(s=-1),q(i,f-r),N(i,e,t,f,b),z(e,t,f,b);else for(var x=f;x<b;x++)e[x]=0,t[x]=0;if(0===o){for(var w=0;w<i.length;w++)C(l,i[w])||(i[w].running=!1);i=l,l=null;for(var M=0;M<i.length;M++)i[M].amount=+!!i[M].on,i[M].dir=0,i[M].running=i[M].on;s=1,u=R()}f=b;continue}q(i,f-r),N(i,e,t,f,c),(0!==s||1!==o)&&z(e,t,f,c),f=c}for(var k=d,P=h,S=0,E=0,_=0,A=r;A<c;A++){var T=e[A],I=t[A],D=T<0?-T:T,L=I<0?-I:I;D>k&&(k=D),L>P&&(P=L),S+=T*T,E+=I*I,_+=T*I}d=k,h=P,p+=S,v+=E,g+=_,y+=c-r,n+=c-r},set:function(e,t){for(var r=D(),a=0;a<r.length;a++)if(r[a].id===e)return r[a].processor.set(t),!0;return!1},replace:function(e){T(e,!1)},meters:function(){for(var e={},t={},r=D(),a=0;a<r.length;a++){var n=r[a].running;e[r[a].id]=n&&r[a].on?r[a].processor.reduction():0,t[r[a].id]=n&&r[a].on?r[a].processor.level():-1/0}var i=Math.sqrt(p*v),l={peakL:d,peakR:h,rmsL:y>0?Math.sqrt(p/y):0,rmsR:y>0?Math.sqrt(v/y):0,corr:i>0?g/i:0,gr:e,level:t};return d=0,h=0,p=0,v=0,g=0,y=0,l},probe:function(e,t){(e!==b||t!==x)&&(w.fill(0),k=0),b=e,x=t},spectrum:function(e){if(null===b||0===k)return!1;k=0;for(var t=0;t<2048;t++){var r=M+t;r>=2048&&(r-=2048),P[t]=w[r]*E[t],S[t]=0}!function(e,t){for(var r=e.length,a=1,n=0;a<r;a++){for(var i=r>>1;n&i;i>>=1)n^=i;if(a<(n^=i)){var l=e[a];e[a]=e[n],e[n]=l;var o=t[a];t[a]=t[n],t[n]=o}}for(var s=2;s<=r;s<<=1)for(var u=-2*Math.PI/s,c=Math.cos(u),f=Math.sin(u),m=0;m<r;m+=s)for(var d=1,h=0,p=0;p<s/2;p++){var v=m+p,g=v+s/2,y=e[g]*d-t[g]*h,b=e[g]*h+t[g]*d;e[g]=e[v]-y,t[g]=t[v]-b,e[v]+=y,t[v]+=b;var x=d*c-h*f;h=d*f+h*c,d=x}}(P,S);for(var a=.001953125,n=e.length<1024?e.length:1024,i=0;i<n;i++){var l=Math.sqrt(P[i]*P[i]+S[i]*S[i])*a;e[i]=l>1e-10?20*Math.log10(l):-200}return!0},reset:function(){n=0;for(var e=i.concat(l||[]),t=0;t<e.length;t++)e[t].processor.reset(),e[t].ringL.fill(0),e[t].ringR.fill(0),e[t].ringAt=0;d=0,h=0,p=0,v=0,g=0,y=0,w.fill(0),k=0},clock:function(e){n=Math.round(e)}}},response:function(e,t,r,a,n,o){var s=a.length<n.length?a.length:n.length;if("eq"===e)return function(e,t,r,a,n){for(var l=new Float64Array(8),o=new Float64Array(5),s=r.length<a.length?r.length:a.length,u=n?0:i(e,"output",0),c=0;c<s;c++)a[c]=u;for(var f=1;f<=8;f++)if(!n||f===n){w(e,f,l);for(var m=0;m<2;m++){var d=4*m;if(!(l[d]<0)){h(l[d],l[d+1],l[d+2],l[d+3],t,o,0);for(var v=0;v<s;v++)a[v]+=p(o,0,r[v],t)}}}return a}(t||{},r,a,n,o);if("deesser"===e){var u=new Float64Array(5);h(3,l(i(t,"freq",6500),1e3,.45*r),0,.7071067811865476,r,u,0);for(var c=0;c<s;c++)n[c]=p(u,0,a[c],r);return n}for(var f=0;f<s;f++)n[f]=0;return n},curve:function(e,t,r){if("compressor"===e){var a=t||{};return r+M(r,i(a,"threshold",-18),k(i(a,"ratio",3)),Math.max(0,i(a,"knee",6)))+P(a)}if("gate"===e){var n=t||{};return r+E(r,i(n,"threshold",-45),Math.min(0,i(n,"range",-40)),Math.max(1,i(n,"ratio",20)))}return r},latency:function(e,t){for(var r,a,i=0,l=e&&e.inserts?e.inserts:[],o=0;o<l.length;o++)n(l[o].type)&&(i+=(r=l[o].type,a=l[o].params,"compressor"===r||"gate"===r?S(a||{},t):"limiter"===r?_(t):24*("saturation"===r)));return i},tail:function(e,t){for(var r,a,i=0,l=e&&e.inserts?e.inserts:[],o=0;o<l.length;o++)!1!==l[o].on&&n(l[o].type)&&(i+=(r=l[o].type,a=l[o].params,"delay"===r?A(a||{},t):"reverb"===r?D(a||{},t):0));return i}}}],753240),e.s(["soundCore",0,function(){function e(e){return e>0?-.691+10*Math.log10(e):-1/0}function t(e){return Math.pow(10,(e+.691)/10)}function r(e){var t=new Float64Array(10),r=.7071752369554196,a=Math.tan(1681.974450955533*Math.PI/e),n=1+a/.7071752369554196+a*a;return t[0]=(1.5848647011308556+1.2587209302325617*a/r+a*a)/n,t[1]=2*(a*a-1.5848647011308556)/n,t[2]=(1.5848647011308556-1.2587209302325617*a/r+a*a)/n,t[3]=2*(a*a-1)/n,t[4]=(1-a/r+a*a)/n,r=.5003270373238773,n=1+(a=Math.tan(38.13547087602444*Math.PI/e))/r+a*a,t[5]=1,t[6]=-2,t[7]=1,t[8]=2*(a*a-1)/n,t[9]=(1-a/r+a*a)/n,t}function a(e){for(var t=1,r=1,a=e*e/4,n=1;n<80&&(r*=a/(n*n),t+=r,!(r<1e-17*t));n++);return t}function n(e,t){for(var r=e*t/2,n=a(6.76),i=[],l=1;l<e;l++){for(var o=new Float64Array(t),s=0,u=0;u<t;u++){var c=e*u+l,f=(c-r)/e,m=0===f?1:Math.sin(Math.PI*f)/(Math.PI*f),d=(c-r)/r,h=a(6.76*Math.sqrt(Math.max(0,1-d*d)))/n;o[t-1-u]=m*h,s+=m*h}for(var p=0;p<t;p++)o[p]/=s;i.push(o)}return i}return{kWeighting:r,interpolator:n,lufs:e,makeMeter:function(e,t){for(var a=r(e),i=a[0],l=a[1],o=a[2],s=a[3],u=a[4],c=a[5],f=a[6],m=a[7],d=a[8],h=a[9],p=Math.round(.1*e),v=n(4,24),g=new Float64Array(4*t),y=[],b=0;b<t;b++)y.push(new Float32Array(48));var x=0,w=0,M=0,k=0,P=0;function S(e,t,r,a,n){for(var p=4*e,b=g[p],x=g[p+1],w=g[p+2],S=g[p+3],E=y[e],_=n,A=0,T=k,C=P,I=r;I<a;I++){var D=t[I],L=i*D+b;b=l*D-s*L+x,x=o*D-u*L;var R=c*L+w;w=f*L-d*R+S,S=m*L-h*R,A+=R*R;var F=D<0?-D:D;F>C&&(C=F),F>T&&(T=F),E[_]=D,E[_+24]=D,24==++_&&(_=0);var O=E[_+12-1],N=E[_+12];if(O<0&&(O=-O),N<0&&(N=-N),(O>N?O:N)>=.4*T)for(var z=0;z<3;z++){for(var q=v[z],B=0,H=0;H<24;H++)B+=E[_+H]*q[H];B<0&&(B=-B),B>T&&(T=B)}}g[p]=b,g[p+1]=x,g[p+2]=w,g[p+3]=S,M+=A,k=T,P=C}return{hop:p,push:function(e,r,a,n){for(var i=r;i<a;){for(var l=a-i<p-w?a-i:p-w,o=0;o<t;o++)S(o,e[o<e.length?o:e.length-1],i,i+l,x);x=(x+l)%24,w+=l,i+=l,w===p&&(n(M/p,k,P),w=0,M=0,k=0,P=0)}},finish:function(){for(var e=new Float32Array(12),r=M,a=w,n=g.slice(0),i=0;i<t;i++)S(i,e,0,12,x);return x=(x+12)%24,M=r,w=a,g.set(n),{truePeak:k,samplePeak:P}},reset:function(){for(var e=0;e<g.length;e++)g[e]=0;for(var r=0;r<t;r++)y[r].fill(0);x=0,w=0,M=0,k=0,P=0}}},makeLimiter:function(e,t,r,a,i){for(var l=n(4,24),o=Math.pow(10,(r-.1)/20),s=Math.max(1,Math.round(e*a/1e3)),u=s+12,c=1-Math.exp(-1/(e*i/1e3)),f=1-Math.exp(-1/(.4*e)),m=[],d=[],h=0;h<t;h++)m.push(new Float32Array(48)),d.push(new Float32Array(u));var p=0,v=0,g=new Float32Array(s+1),y=0,b=2*s+2,x=new Float64Array(b),w=new Float32Array(b),M=0,k=0,P=new Float32Array(s),S=0,E=0,_=0,A=1,T=1,C=0,I=1,D=0,L=0;function R(){for(var e=0;e<t;e++)m[e].fill(0),d[e].fill(0);g.fill(1),P.fill(1),E=s,p=0,v=0,y=0,S=0,M=0,k=0,_=0,A=1,T=1,C=0,I=1,D=0,L=0}return R(),{latency:u,process:function(e,r,a,n,i){for(var h=e.length-1,R=a;R<n;R++){var F,O=0,N=p+1;for(24===N&&(N=0),F=0;F<t;F++){var z=e[F<h?F:h][R],q=m[F];q[p]=z,q[p+24]=z;var B=q[N+12-1],H=q[N+12];if(B<0&&(B=-B),H<0&&(H=-H),B>O&&(O=B),(B>H?B:H)>=.4*o)for(var U=0;U<3;U++){for(var W=l[U],G=0,$=0;$<24;$++)G+=q[N+$]*W[$];G<0&&(G=-G),G>O&&(O=G)}}p=N;for(var K=O>o?o/O:1;k>0&&w[(M+k-1)%b]>=K;)k--;var V=(M+k)%b;for(x[V]=_,w[V]=K,k++;x[M]<_-2*s;)M=(M+1)%b,k--;var Y=w[M];E+=Y-P[S],P[S]=Y,++S===s&&(S=0);var j=E/s;g[y]=K,++y>s&&(y=0);var X=g[y],Z=j<X?j:X;Z>1&&(Z=1),T=Z<T?Z:T+(Z-T)*c;var J=1-.8*(C+=(1-T-C)*f);(A=T<J?T:J)<I&&(I=A),A<.8913&&D++,L++,_++;var Q=i+(R-a);for(F=0;F<t;F++){var ee=d[F],et=e[F<h?F:h][R],er=ee[v];ee[v]=et,F<r.length&&(r[F][Q]=er*A)}++v===u&&(v=0)}},stats:function(){return{minGain:I,reduced:D,total:L}},reset:R}},windowLufs:function(t,r,a){if(r+1<a)return-1/0;for(var n=0,i=r-a+1;i<=r;i++)n+=t[i];return e(n/a)},integrated:function(r,a){var n,i,l=t(-70),o=0,s=0;for(n=3;n<a;n++)(i=(r[n-3]+r[n-2]+r[n-1]+r[n])/4)>l&&(o+=i,s++);if(0===s)return-1/0;var u=o/s*.1,c=0,f=0;for(n=3;n<a;n++)(i=(r[n-3]+r[n-2]+r[n-1]+r[n])/4)>l&&i>u&&(c+=i,f++);return f>0?e(c/f):-1/0},range:function(r,a){for(var n=t(-70),i=[],l=0,o=0;o<a;o++)l+=r[o],o>=30&&(l-=r[o-30]),o>=29&&l/30>n&&i.push(l/30);if(i.length<2)return 0;for(var s=0,u=0;u<i.length;u++)s+=i[u];for(var c=s/i.length*.01,f=[],m=0;m<i.length;m++)i[m]>c&&f.push(i[m]);if(f.length<2)return 0;f.sort(function(e,t){return e-t});var d=f[Math.round((f.length-1)*.1)];return e(f[Math.round((f.length-1)*.95)])-e(d)}}}],857756)},482671,e=>{"use strict";var t=e.i(753240);let r=(0,e.i(857756).soundCore)(),a=e=>e>0?20*Math.log10(e):-1/0,n=e=>10**(e/20);function i(e,t,n,i){let l=-1/0,o=-1/0,s=0,u=0;for(let r=0;r<t;r++)s+=e[r],u+=e[r],r>=30&&(s-=e[r-30]),r>=4&&(u-=e[r-4]),r>=29&&s/30>l&&(l=s/30),r>=3&&u/4>o&&(o=u/4);return{integrated:r.integrated(e,t),shortTermMax:l>0?r.lufs(l):-1/0,momentaryMax:o>0?r.lufs(o):-1/0,range:r.range(e,t),truePeakDb:a(n),samplePeakDb:a(i),seconds:t/10}}class l extends Error{constructor(){super("Cancelled."),this.name="MeasureCancelled"}}let o=null;function s(e){let t="u">typeof performance?performance.now():0;return async()=>{if(e?.aborted||!(("u">typeof performance?performance.now():0)-t<12)&&(await new Promise(e=>setTimeout(e,0)),t="u">typeof performance?performance.now():0,e?.aborted))throw new l}}async function u({channels:e,sampleRate:t,gainDb:l=0,limiterCeilingDb:o=null,signal:c,onProgress:f}){let m=e[0]?.length??0,d=Math.max(1,e.length),h=r.makeMeter(t,d),p=null===o?null:r.makeLimiter(t,d,o,5,60),v=[],g=0,y=0,b=(e,t,r)=>{v.push(e),t>g&&(g=t),r>y&&(y=r)},x=n(l),w=1===x&&!p,M=10*h.hop,k=w?[]:e.map(()=>new Float32Array(M)),P=s(c);for(let t=0;t<m;t+=M){let r=Math.min(m,t+M);if(w)h.push(e,t,r,b);else{let a=r-t;for(let r=0;r<d;r++){let n=e[r],i=k[r];for(let e=0;e<a;e++)i[e]=n[t+e]*x}p&&p.process(k,k,0,a,0),h.push(k,0,a,b)}f?.(r/Math.max(1,m)),await P()}if(p){let t=e.map(()=>new Float32Array(p.latency));p.process(t,t,0,p.latency,0),h.push(t,0,p.latency,b)}let S=h.finish();S.truePeak>g&&(g=S.truePeak),S.samplePeak>y&&(y=S.samplePeak);let E=p?.stats();return{...i(v,v.length,g,y),seconds:m/t,limiterDb:E?a(E.minGain):0,limiterShare:E&&E.total>0?E.reduced/E.total:0}}async function c({channels:e,sampleRate:t,gainDb:i=0,limiterCeilingDb:l=null,signal:o}){let u=e[0]?.length??0,f=n(i);if(0===u||1===f&&null===l)return{limiterDb:0,limiterShare:0};let m=s(o),d=Math.round(t);if(null===l){for(let t=0;t<u;t+=d){let r=Math.min(u,t+d);for(let a of e)for(let e=t;e<r;e++)a[e]*=f;await m()}return{limiterDb:0,limiterShare:0}}let h=r.makeLimiter(t,e.length,l,5,60),p=h.latency,v=e.map(()=>new Float32Array(d)),g=e.map(()=>new Float32Array(d)),y=(t,r)=>{let a=Math.max(0,p-r);for(let n=0;n<e.length;n++){let i=e[n],l=g[n];for(let e=a;e<t;e++){let t=r+e-p;t<u&&(i[t]=l[e])}}};for(let t=0;t<u;t+=d){let r=Math.min(u,t+d)-t;for(let a=0;a<e.length;a++){let n=e[a],i=v[a];for(let e=0;e<r;e++)i[e]=n[t+e]*f}h.process(v,g,0,r,0),y(r,t),await m()}for(let e of v)e.fill(0);for(let e=0;e<p;e+=d){let t=Math.min(p-e,d);h.process(v,g,0,t,0),y(t,u+e)}let b=h.stats();return{limiterDb:a(b.minGain),limiterShare:b.total>0?b.reduced/b.total:0}}async function f({channels:e,sampleRate:t,signal:a,onProgress:n}){let i=e[0]?.length??0,l=r.makeMeter(t,Math.max(1,e.length)),o=new Float64Array(Math.floor(i/l.hop)),u=0,c=0,m=0,d=(e,t,r)=>{o[u++]=e,t>c&&(c=t),r>m&&(m=r)},h=s(a),p=10*l.hop;for(let t=0;t<i;t+=p){let r=Math.min(i,t+p);l.push(e,t,r,d),n?.(r/Math.max(1,i)),await h()}let v=l.finish();return v.truePeak>c&&(c=v.truePeak),v.samplePeak>m&&(m=v.samplePeak),{energies:o.subarray(0,u),truePeak:c,samplePeak:m}}e.s(["LIMITER_LOOKAHEAD_MS",0,5,"LIMITER_RELEASE_MS",0,60,"MeasureCancelled",0,l,"applyMasterInPlace",0,c,"core",0,r,"energiesOf",0,f,"fromDb",0,n,"kernel",0,function(){return o??=(0,t.chainCore)(r)},"measureProgramme",0,u,"pacer",0,s,"stretchLoudness",0,function(e,t,a){let n=Math.max(0,Math.min(e.length,Math.floor(t))),i=Math.max(n,Math.min(e.length,Math.ceil(a))),l=e.subarray(n,i),o=-1/0,s=0,u=10**(-69.309/10);for(let e=0;e<l.length;e++)if(l[e]>u&&s++,e>=3){let t=(l[e-3]+l[e-2]+l[e-1]+l[e])/4;t>o&&(o=t)}let c=r.integrated(l,l.length);if(!Number.isFinite(c)&&l.length>0){let e=0;for(let t=0;t<l.length;t++)e+=l[t];c=r.lufs(e/l.length),o=Math.max(o,e/l.length)}return{loudness:c,momentary:o>0?r.lufs(o):-1/0,seconds:s/10}},"summarise",0,i,"toDb",0,a])},386817,e=>{"use strict";var t=e.i(668682),r=e.i(482671);let a=Object.freeze({gainDb:0}),n=(e,t,r)=>Math.min(r,Math.max(t,e));function i(e){let r=e??{},a="number"==typeof r.gainDb&&Number.isFinite(r.gainDb)?n(Math.round(100*r.gainDb)/100,-60,24):0,i="number"==typeof r.ceilingDb&&Number.isFinite(r.ceilingDb)?n(Math.round(10*r.ceilingDb)/10,-12,0):void 0,l=void 0===i?{gainDb:a}:{gainDb:a,ceilingDb:i},o=(0,t.cleanInserts)(r.inserts);o.length&&(l.inserts=o);let s=(0,t.cleanBuses)(r.buses);return s.length&&(l.buses=s),l}let l=new WeakMap;function o(e){let t=e?.main?.master;if(!t||"object"!=typeof t)return a;let r=l.get(t);if(r&&r.of.gainDb===t.gainDb&&r.of.ceilingDb===t.ceilingDb&&r.of.inserts===t.inserts&&r.of.buses===t.buses)return r.master;let n=i(t);return l.set(t,{of:{...t},master:n}),n}let s=(e,t)=>e===t||JSON.stringify(e??[])===JSON.stringify(t??[]),u=e=>0===e.gainDb&&void 0===e.ceilingDb&&!e.inserts?.length&&!e.buses?.length,c=e=>0===e.gainDb&&void 0===e.ceilingDb,f=(e,t)=>e.gainDb===t.gainDb&&e.ceilingDb===t.ceilingDb&&s(e.inserts,t.inserts)&&s(e.buses,t.buses);async function m({buffer:e,tracks:t}){let a=o(t);if(c(a))return;let n=Array.from({length:e.numberOfChannels},(t,r)=>e.getChannelData(r));await (0,r.applyMasterInPlace)({channels:n,sampleRate:e.sampleRate,gainDb:a.gainDb,limiterCeilingDb:a.ceilingDb??null})}e.s(["MASTER_DB_MAX",0,24,"MASTER_DB_MIN",0,-60,"NO_MASTER",0,a,"TRUE_PEAK_CEILING_DB",0,-1,"applyMasterToBuffer",0,m,"isNoMaster",0,u,"isPlainMaster",0,c,"masterOf",0,o,"sameMaster",0,f,"withMaster",0,function(e,t){let r=o(e),a=i({...t,inserts:t.inserts??r.inserts,buses:t.buses??r.buses});if(f(a,r))return e;let{master:n,...l}=e.main;return{...e,main:u(a)?l:{...l,master:a}}}])},780863,e=>e.a(async(t,r)=>{try{var a=e.i(972640),n=e.i(668682),i=e.i(482671),l=t([a]);function o(e){let t=Math.max(0,Math.round(e)),r=new Float32Array(Math.max(1,t)),a=new Float32Array(Math.max(1,t)),n=0;return{length:t,process(e,i,l){if(0!==t)for(let o=0;o<l;o++){let l=r[n],s=a[n];r[n]=e[o],a[n]=i[o],e[o]=l,i[o]=s,++n===t&&(n=0)}}}}function s(e,t,r,n,i){if(1===n&&0===i)return;let l=(0,a.panMatrix)(i);for(let a=0;a<r;a++){let r=e[a],i=t[a];e[a]=(l.ll*r+l.lr*i)*n,t[a]=(l.rl*r+l.rr*i)*n}}function u(e,t,r,a,n,i=1){if(0!==i){if(1===i){for(let i=0;i<n;i++)e[i]+=r[i],t[i]+=a[i];return}for(let l=0;l<n;l++)e[l]+=r[l]*i,t[l]+=a[l]*i}}async function c({tracks:e,sources:t,output:r,sampleRate:a,windowSeconds:l=30,signal:f,kernel:m=(0,i.kernel)()}){let d=r[0].length,h=(0,n.resolveMix)(e),p=new Map;for(let e of t){let t=p.get(e.stripId);t?t.push(e):p.set(e.stripId,[e])}let v=function(e,t,r,a=(0,i.kernel)()){let l=new Map,o=new Set,s=0;for(let i of t){let t=e.strips.get(i),u=t&&t.chain.inserts.length?a.latency(t.chain,r):0;if(l.set(i,u),u>s&&(s=u),t)for(let e of(t.out!==n.MASTER_STRIP&&o.add(t.out),t.sends))o.add(e.bus)}let u=new Map,c=0;for(let t of e.buses){if(!o.has(t.id))continue;let e=t.chain.inserts.length?a.latency(t.chain,r):0;u.set(t.id,e),e>c&&(c=e)}let f=e.master.inserts.length?a.latency(e.master,r):0;return{strips:l,buses:u,tracksMax:s,busesMax:c,master:f,total:s+c+f}}(h,p.keys(),a,m),g=[],y=[];for(let[e,t]of p){let r=h.strips.get(e)??null;if(!r){y.push(...t);continue}let n=r.chain.inserts.length?m.makeChain(a,r.chain):null,i=n?n.latency():0;g.push({id:e,strip:r,sources:t,chain:n,align:o(v.tracksMax-i)})}y.length&&g.push({id:"",strip:null,sources:y,chain:null,align:o(v.tracksMax)});let b=Math.max(1,Math.round(l*a)),x=new Float32Array(b),w=new Float32Array(b),M=new Float32Array(b),k=new Float32Array(b),P=o(v.busesMax),S=h.buses.filter(e=>v.buses.has(e.id)).map(e=>{let t=e.chain.inserts.length?m.makeChain(a,e.chain):null;return{bus:e,chain:t,align:o(v.busesMax-(t?t.latency():0)),left:new Float32Array(b),right:new Float32Array(b)}}),E=new Map(S.map(e=>[e.bus.id,e])),_=h.master.inserts.length?m.makeChain(a,h.master):null,A=v.total,T=(0,i.pacer)(f),C=new Set;try{for(let e=0;e<d+A;e+=b){let t=Math.min(d+A,e+b),a=t-e,i=Math.min(t,d);for(let e of(M.fill(0,0,a),k.fill(0,0,a),S))e.left.fill(0,0,a),e.right.fill(0,0,a);for(let r of g){if(x.fill(0,0,a),w.fill(0,0,a),e<d)for(let t of r.sources)t.start>=i||t.end<=e||await t.mix(x,w,e,i);r.chain?.process(x,w,0,a),r.align.process(x,w,a);let l=r.strip;if(l){for(let e of l.sends){let t=e.pre?E.get(e.bus):void 0;t&&u(t.left,t.right,x,w,a,e.gain)}for(let e of(s(x,w,a,l.gain,l.pan),l.sends)){let t=e.pre?void 0:E.get(e.bus);t&&u(t.left,t.right,x,w,a,e.gain)}let e=l.out===n.MASTER_STRIP?null:E.get(l.out);e?u(e.left,e.right,x,w,a):u(M,k,x,w,a)}else u(M,k,x,w,a);for(let e of r.sources)e.end<=t&&!C.has(e)&&(C.add(e),e.release?.());await T()}for(let e of(P.process(M,k,a),S))e.chain?.process(e.left,e.right,0,a),e.align.process(e.left,e.right,a),s(e.left,e.right,a,e.bus.gain,e.bus.pan),u(M,k,e.left,e.right,a,+!e.bus.muted);_?.process(M,k,0,a);let[l,o]=r;for(let t=0;t<a;t++){let r=e+t-A;r<0||r>=d||(l[r]=M[t],o[r]=k[t])}await T()}}finally{for(let e of t)C.has(e)||e.release?.()}return{latency:A}}[a]=l.then?(await l)():l,e.s(["renderConsoleMix",0,c]),r()}catch(e){r(e)}},!1),83457,e=>{"use strict";class t{status;rendered;debounceMs;active;pending;ready;constructor(e,t,r=300){this.status=e,this.rendered=t,this.debounceMs=r,this.active=new Map,this.pending=new Map,this.ready=new Map}static MAX_READY_CACHE=48;render(e){let r=this.ready.get(e.key);if(r)return this.ready.delete(e.key),this.ready.set(e.key,r),Promise.resolve(r);let a=this.pending.get(e.key);if(a)return a;let n=Promise.resolve().then(e.render).then(r=>{let a={key:e.key,file:r};if(this.ready.set(e.key,a),this.ready.size>t.MAX_READY_CACHE){let e=new Set;for(let t of this.active.values())e.add(t.request.key),t.playing&&e.add(t.playing.key);for(let r of this.ready.keys()){if(this.ready.size<=t.MAX_READY_CACHE)break;e.has(r)||this.ready.delete(r)}}return this.pending.delete(e.key),this.settle(e.key,a),a},t=>{throw this.pending.delete(e.key),this.settle(e.key,null,t),t});return this.pending.set(e.key,n),n}isReady(e){return this.ready.has(e)}playing(e,t){let r=this.active.get(e);return void 0===t?r?.playing??null:this.ready.get(t)??(r?.request.key===t?r.playing:null)}sync(e){let t=new Set(e.map(e=>e.elementId));for(let[e,r]of this.active)t.has(e)||(clearTimeout(r.timer),this.active.delete(e),this.status(r.request,!1));for(let t of e){let e=this.active.get(t.elementId);if(e?.request.key===t.key)continue;clearTimeout(e?.timer);let r=this.ready.get(t.key),a=e?.request.source===t.source&&e.request.chain===t.chain?e.playing:null,n={request:t,playing:r??a};if(this.active.set(t.elementId,n),this.status(t,!r),r)continue;let i=()=>{n.timer=void 0,this.render(t).catch(()=>{})};e&&!this.pending.has(t.key)?n.timer=setTimeout(i,this.debounceMs):i()}}settle(e,t,r){let a=!1;for(let n of this.active.values())n.request.key===e&&(clearTimeout(n.timer),n.timer=void 0,t&&(n.playing=t,a=!0),this.status(n.request,!1,r));a&&this.rendered()}}e.s(["AudioFxPreview",0,t])},600383,e=>e.a(async(t,r)=>{try{e.s(["audioFxForPlayback",()=>H,"audioFxPlaybackKey",()=>ex,"collectAudibleCandidates",()=>Z,"collectAudioClips",()=>eo,"createAudioContext",()=>j,"createTimelineAudioBuffer",()=>es,"decodeAudioToFloat32",()=>X,"isAudioAbortError",()=>G,"prepareSpeech",()=>W,"subscribeFxRendered",()=>F,"syncAudioFxPreview",()=>U,"timelineExpectsExportAudio",()=>Q,"timelineHasAudio",()=>J,"useAudioFxStatus",()=>ep]);var a=e.i(835059),n=e.i(496504),i=e.i(25661),l=e.i(929908),o=e.i(939738),s=e.i(799153),u=e.i(837270),c=e.i(520200),f=e.i(786419),m=e.i(335419),d=e.i(517940),h=e.i(903548);e.i(803840);var p=e.i(836310),v=e.i(109786),g=e.i(233167),y=e.i(221836),b=e.i(220476),x=e.i(801909),w=e.i(44101),M=e.i(732750),k=e.i(848227),P=e.i(768834),S=e.i(972640),E=e.i(846696),_=e.i(327866),A=e.i(386817),T=e.i(86431),C=e.i(668682),I=e.i(780863),D=e.i(649906),L=e.i(83457),R=t([l,o,s,y,b,x,M,S,I]);[l,o,s,y,b,x,M,S,I]=R.then?(await R)():R;let eh=new Set;function F(e){return eh.add(e),()=>eh.delete(e)}let ep=(0,P.create)(()=>({applying:{},error:{}})),ev=new L.AudioFxPreview(({elementId:e,name:t},r,a)=>{let i=void 0===a?"":a instanceof Error?a.message:String(a);ep.setState(t=>{if(!!t.applying[e]===r&&(t.error[e]??"")===i)return t;let a={...t.applying},n={...t.error};return r?a[e]=!0:delete a[e],i?n[e]=i:delete n[e],{applying:a,error:n}}),i&&E.toast.error((0,n.t)("Audio effects on «{name}»: {message}",{name:t,message:i}))},()=>{for(let e of eh)e()}),eg=new WeakMap,ey=0;function O(e,t){let r;if(D.DEMO)return null;let a=(0,k.readFxChain)(e);if(0===a.length)return null;let n="audio"===e.type&&"library"===e.sourceType?`library:${e.sourceUrl}`:t?(r=eg.get(t.file),void 0===r&&(r=++ey,eg.set(t.file,r)),`media:${t.id}:${r}`):null;if(!n)return null;let i=(0,k.fxSettingsOf)(e),l=(0,k.fxSettingsKey)(i);return{key:`${n}|${a.join(",")}${l?`|${l}`:""}`,chain:a.join(","),settings:Object.keys(i).length?JSON.stringify(i):"",source:n}}function N(e){let t=Math.min(ew,e.numberOfChannels),r=e.length,a=new DataView(new ArrayBuffer(44+r*t*2)),n=(e,t)=>{for(let r=0;r<t.length;r++)a.setUint8(e+r,t.charCodeAt(r))};n(0,"RIFF"),a.setUint32(4,36+r*t*2,!0),n(8,"WAVE"),n(12,"fmt "),a.setUint32(16,16,!0),a.setUint16(20,1,!0),a.setUint16(22,t,!0),a.setUint32(24,e.sampleRate,!0),a.setUint32(28,e.sampleRate*t*2,!0),a.setUint16(32,2*t,!0),a.setUint16(34,16,!0),n(36,"data"),a.setUint32(40,r*t*2,!0);let i=Array.from({length:t},(t,r)=>e.getChannelData(r)),l=44;for(let e=0;e<r;e++)for(let t of i){let r=Math.max(-1,Math.min(1,t[e]));a.setInt16(l,r<0?32768*r:32767*r,!0),l+=2}return new Blob([a.buffer],{type:"audio/wav"})}async function z(e,t){let r=j({sampleRate:eM});try{let a=null;if("audio"===e.type&&"library"===e.sourceType){let t=await en(e.sourceUrl,e.name);a=await r.decodeAudioData(await t.arrayBuffer())}else t&&(a=await er({asset:t,audioContext:r}));if(!a)throw Error("This clip has no readable audio.");return a}finally{r.close()}}let eb=new Map;function q(e,t){let r=O(e,t);return r?{...r,elementId:e.id,name:e.name,render:async()=>{let a=eb.get(r.source);a||(a=z(e,t).then(N),eb.set(r.source,a),a.catch(()=>eb.delete(r.source)));let i=new URLSearchParams({chain:r.chain});r.settings&&i.set("settings",r.settings);let l=await fetch(`/api/audio/fx?${i}`,{method:"POST",headers:{"Content-Type":"audio/wav","X-Studio":"1"},body:await a});if(!l.ok){let e=await l.json().catch(()=>null);throw Error(e?.error??(0,n.t)("Audio effects failed (HTTP {status}).",{status:l.status}))}return new File([await l.blob()],`${e.name} (effects).wav`,{type:"audio/wav"})}}:null}function B(e,t){let r=q(e,t);return r?ev.render(r).then(({file:e})=>e):null}function H(e,t){let r=O(e,t);return r?ev.playing(e.id,r.key):null}let ex=e=>ev.playing(e)?.key??"";function U(e,t){let r=[];if(e&&!D.DEMO){let a=new Map(t.map(e=>[e.id,e]));for(let t of[e.main,...e.overlay,...e.audio])for(let e of t.elements){if(!(0,s.canElementHaveAudio)(e))continue;let t=(0,s.hasMediaId)(e)?a.get(e.mediaId)??null:null;if(!(0,o.doesElementHaveEnabledAudio)({element:e,mediaAsset:t}))continue;let n=q(e,t);n&&r.push(n)}}ev.sync(r)}async function W({tracks:e,mediaAssets:t}){let r=[];for(let a of(0,x.collectVoiceElements)({tracks:e,mediaAssets:t})){let e=(0,x.voiceSourceOf)(a);e&&r.push((0,M.analyseSpeech)(e))}await Promise.all(r)}window.__gzAudioFx={render:async(e,t)=>{let r=await B(e,t);return r?new Uint8Array(await r.arrayBuffer()):null},key:(e,t)=>O(e,t)?.key??null,ready:(e,t)=>{let r=O(e,t);return!!r&&ev.isReady(r.key)},exportMix:async(e,t,r)=>{let a=await es({tracks:e,mediaAssets:t,duration:r,normalize:!1});return a?new Uint8Array(await N(a).arrayBuffer()):null}};let ew=2,eM=48e3;class ek extends Error{clipId;clipName;assetId;interval;cause;constructor(e,t){const r=e.clipName?`\xab${e.clipName}\xbb (${e.clipId})`:e.clipId,a=e.assetId?` [asset ${e.assetId}]`:"",n=e.interval?` at ${e.interval.from.toFixed(2)}s–${e.interval.to.toFixed(2)}s`:"",i=e.cause instanceof Error?e.cause.message:"string"==typeof e.cause&&e.cause?e.cause:"";super(t??`Failed to decode audio for ${r}${a}${n}${i?`: ${i}`:""}`),this.name="AudioDecodeError",this.clipId=e.clipId,this.clipName=e.clipName,this.assetId=e.assetId,this.interval=e.interval,this.cause=e.cause}}function G(e){return(e instanceof DOMException||e instanceof Error)&&"AbortError"===e.name}function $(e){if(e?.aborted){if(e.reason instanceof Error){if("AbortError"===e.reason.name)throw e.reason;throw new DOMException(e.reason.message||"Audio mix cancelled","AbortError")}throw new DOMException("Audio mix cancelled","AbortError")}}function K(e){try{e.stop()}catch{}try{e.disconnect()}catch{}}async function V({buffer:e,written:t,targetSampleRate:r,signal:a}){$(a);let n=new OfflineAudioContext(e.numberOfChannels,Math.max(1,Math.ceil(t*(r/e.sampleRate))),r),i=n.createBufferSource();i.buffer=e,i.connect(n.destination),i.start(0);let l=()=>K(i);a?.addEventListener("abort",l,{once:!0});try{let e=await n.startRendering();return $(a),e}finally{a?.removeEventListener("abort",l),K(i)}}async function Y(e){"function"!=typeof e.close||"state"in e&&"closed"===e.state||await Promise.resolve(e.close()).catch(()=>{})}let eP=(e,t,r=!1)=>(0,x.makeClipEnvelope)({element:e,startTime:e.startTime/b.TICKS_PER_SECOND,duration:e.duration/b.TICKS_PER_SECOND,voiceRanges:t,trackMuted:r});function j({sampleRate:e}={}){return new(window.AudioContext||window.webkitAudioContext)(e?{sampleRate:e}:void 0)}async function X({audioBlob:e,sampleRate:t}){let r,a=await e.arrayBuffer(),n=j({sampleRate:t});try{r=await n.decodeAudioData(a)}finally{await n.close().catch(()=>{})}let i=r.numberOfChannels,l=r.length,o=new Float32Array(l),s=Array.from({length:i},(e,t)=>r.getChannelData(t));for(let e=0;e<l;e++){let t=0;for(let r of s)t+=r[e];o[e]=t/i}return{samples:o,sampleRate:r.sampleRate}}function Z({tracks:e,mediaAssets:t}){let r=[...e.overlay,e.main,...e.audio],a=new Map(t.map(e=>[e.id,e])),n=[],i=(0,T.silencedBySolo)(e);for(let e of r)if(!(0,T.isTrackSilent)(e,i))for(let t of e.elements){if(!(0,s.canElementHaveAudio)(t)||t.duration<=0)continue;let r=(0,s.hasMediaId)(t)?a.get(t.mediaId)??null:null;(0,o.doesElementHaveEnabledAudio)({element:t,mediaAsset:r})&&n.push({element:t,mediaAsset:r,trackId:e.id})}return n}function J({tracks:e,mediaAssets:t}){return Z({tracks:e,mediaAssets:t}).some(({element:e})=>!(0,l.isElementMuted)({element:e}))}async function Q({tracks:e,mediaAssets:t}){let r=new Set;for(let{element:a,mediaAsset:n}of Z({tracks:e,mediaAssets:t}))if(!(0,l.isElementMuted)({element:a})){if("audio"===a.type||n?.hasAudio===!0)return!0;n&&r.add(n.file)}for(let e of r){let t=new m.Input({source:(0,p.fileSource)(e),formats:d.ALL_FORMATS});try{if(await t.getPrimaryAudioTrack())return!0}catch{return!0}finally{t.dispose()}}return!1}async function ee({tracks:e,mediaAssets:t,audioContext:r,allowPartial:a=!1,signal:n,onWarning:i}){$(n);let o=Z({tracks:e,mediaAssets:t});await W({tracks:e,mediaAssets:t}),$(n);let c=(0,x.collectVoiceRanges)({tracks:e,mediaAssets:t,speech:M.speechIfReady}),f=new Map(t.map(e=>[e.id,e])),m=[],d=new Map,h=Promise.resolve(),p=(e,t)=>{let r=d.get(e);if(!r){let a=()=>($(n),t());r=h.then(a,a),d.set(e,r),h=r.catch(()=>{})}return r},v=e=>{let t=new ek(e);if(!a)throw t;return i?.({clipId:t.clipId,clipName:t.clipName,assetId:t.assetId,interval:t.interval,message:t.message}),null};for(let{element:e,mediaAsset:t,trackId:a}of o)if($(n),!(0,l.isElementMuted)({element:e})){if("audio"===e.type){let t=e.startTime/b.TICKS_PER_SECOND,i=e.duration/b.TICKS_PER_SECOND,o="upload"===e.sourceType?e.mediaId:void 0,s="upload"===e.sourceType?`asset:${e.mediaId}`:`library:${e.sourceUrl}`;m.push(p(s,()=>et({element:e,mediaMap:f,audioContext:r,strict:!0,signal:n})).then(r=>($(n),r)?{timelineElement:e,buffer:r,startTime:t,duration:i,trimStart:e.trimStart/b.TICKS_PER_SECOND,trimEnd:e.trimEnd/b.TICKS_PER_SECOND,volume:(0,l.resolveEffectiveAudioGain)({element:e,trackMuted:!1,localTime:0}),muted:!1,retime:e.retime,envelope:eP(e,c),trackId:a}:v({clipId:e.id,clipName:e.name,assetId:o,interval:{from:t,to:t+i},cause:Error("Audio source decoded to an empty buffer")}),r=>{if(G(r)||n?.aborted)throw r;return v({clipId:e.id,clipName:e.name,assetId:o,interval:{from:t,to:t+i},cause:r})}));continue}if("video"===e.type){if(!t||!(0,u.mediaSupportsAudio)({media:t}))continue;m.push(Promise.resolve({timelineElement:e,buffer:null,asset:t,startTime:e.startTime/b.TICKS_PER_SECOND,duration:e.duration/b.TICKS_PER_SECOND,trimStart:e.trimStart/b.TICKS_PER_SECOND,trimEnd:e.trimEnd/b.TICKS_PER_SECOND,volume:(0,l.resolveEffectiveAudioGain)({element:e,trackMuted:!1,localTime:0}),muted:!1,retime:e.retime,envelope:eP(e,c),trackId:a}))}}let g=await Promise.all(m);$(n);let y=[];for(let e of g)e&&y.push(e);let w=new Map;for(let e of y){$(n);let t=e.timelineElement,a=(0,s.hasMediaId)(t)?f.get(t.mediaId)??null:null,i=B(t,a);if(!i)continue;let l=await i;$(n);let o=w.get(l);o||(o=await r.decodeAudioData(await l.arrayBuffer()),$(n),w.set(l,o)),e.buffer=o}return y}async function et({element:e,mediaMap:t,audioContext:r,strict:a=!1,signal:n}){try{if($(n),"upload"===e.sourceType){let i=t.get(e.mediaId);if(!i){if(a)throw Error(`Missing media asset ${e.mediaId}`);return null}return await er({asset:i,audioContext:r,strict:a,signal:n})}if(e.buffer)return e.buffer;let i=await en(e.sourceUrl,e.name);$(n);let l=await i.arrayBuffer();return $(n),await r.decodeAudioData(l.slice(0))}catch(e){if(a||G(e)||n?.aborted)throw e;return null}}async function er({asset:e,audioContext:t,strict:r=!1,signal:a}){if($(a),"audio"===e.type)try{let r=await e.file.arrayBuffer();return $(a),await t.decodeAudioData(r.slice(0))}catch(e){if(r||G(e)||a?.aborted)throw e;return null}let n=new m.Input({source:(0,p.fileSource)(e.file),formats:d.ALL_FORMATS});try{$(a);let i=await n.getPrimaryAudioTrack();if($(a),!i){if(r&&!0===e.hasAudio)throw Error("Expected audio track is missing from media file");return null}let l=new h.AudioBufferSink(i),o=t.sampleRate,s=await i.computeDuration();$(a);let u=await (0,v.trackBase)(l.buffers(0,.001));$(a);let c=await (0,v.gatherChunks)(ea(l.buffers(0),a),{context:t,base:u,from:0,to:s,maxChannels:ew});if($(a),!c)return null;let f=c.buffer;if(f.sampleRate===o)return f;return await V({buffer:f,written:c.written,targetSampleRate:o,signal:a})}catch(e){if(r||G(e)||a?.aborted)throw e;return null}finally{n.dispose()}}async function*ea(e,t){for await(let r of($(t),e))$(t),yield r}let eS=new Map;function en(e,t){let r=eS.get(e);return r||(r=fetch(e).then(async r=>{if(!r.ok)throw Error(`Library audio fetch failed: ${r.status}`);let a=r.headers.get("content-type")||"audio/mpeg";return _.useMissingLibrary.getState().markFound(e),new File([await r.blob()],t,{type:a})}).catch(async t=>{let r=await (0,_.libraryCopy)(e);if(r)return _.useMissingLibrary.getState().markFound(e),r;throw _.useMissingLibrary.getState().markMissing(e),t}),eS.set(e,r),r.catch(()=>eS.delete(e))),r}async function ei({element:e,muted:t,volume:r}){try{let a=await en(e.sourceUrl,e.name);return{timelineElement:e,id:e.id,sourceKey:`library:${e.sourceUrl}`,file:a,startTime:e.startTime/b.TICKS_PER_SECOND,duration:e.duration/b.TICKS_PER_SECOND,trimStart:e.trimStart/b.TICKS_PER_SECOND,trimEnd:e.trimEnd/b.TICKS_PER_SECOND,volume:r,muted:t,retime:e.retime}}catch(e){return null}}function el({element:e,mediaAsset:t,muted:r,volume:a}){return{timelineElement:e,id:e.id,sourceKey:t.id,file:t.file,startTime:e.startTime/b.TICKS_PER_SECOND,duration:e.duration/b.TICKS_PER_SECOND,trimStart:e.trimStart/b.TICKS_PER_SECOND,trimEnd:e.trimEnd/b.TICKS_PER_SECOND,volume:a,muted:r,retime:e.retime}}async function eo({tracks:e,mediaAssets:t}){let r=[...e.overlay,e.main,...e.audio],a=[],n=new Map(t.map(e=>[e.id,e])),i=[],c=(0,x.collectVoiceRanges)({tracks:e,mediaAssets:t,speech:M.speechIfReady}),f=(e,t)=>{if(!e)return e;e.envelope=eP(e.timelineElement,c,t);let r=e.timelineElement,a=H(r,(0,s.hasMediaId)(r)?n.get(r.mediaId)??null:null);return a&&(e.file=a.file,e.sourceKey=a.key),e},m=(0,T.silencedBySolo)(e);for(let e of r){let t=(0,T.isTrackSilent)(e,m);for(let r of e.elements){if(!(0,s.canElementHaveAudio)(r))continue;let e=(0,s.hasMediaId)(r)?n.get(r.mediaId)??null:null;if(!(0,o.doesElementHaveEnabledAudio)({element:r,mediaAsset:e}))continue;let c=t||(0,l.isElementMuted)({element:r}),m=(0,l.resolveEffectiveAudioGain)({element:r,trackMuted:t,localTime:0});if("audio"===r.type){if("upload"===r.sourceType){let e=n.get(r.mediaId);if(!e)continue;a.push(f(el({element:r,mediaAsset:e,muted:c,volume:m}),t))}else i.push(ei({element:r,muted:c,volume:m}).then(e=>f(e,t)));continue}"video"===r.type&&e&&(0,u.mediaSupportsAudio)({media:e})&&a.push(f(el({element:r,mediaAsset:e,muted:c,volume:m}),t))}}for(let e of(await Promise.all(i)))e&&a.push(e);let d=new Map;for(let e of r)for(let t of e.elements)d.set(t.id,e.id);for(let e of a)e.trackId=d.get(e.id);return a}async function es({tracks:e,mediaAssets:t,duration:r,sampleRate:n=eM,audioContext:l,normalize:o=!1,targetLufs:s,stage:u="master",allowPartial:y=!1,signal:x,onWarning:M,clipReader:k}){$(x);let P=l??j({sampleRate:n}),S=null;try{var E,_;let l,D,L,R,F,O,N=await ee({tracks:e,mediaAssets:t,audioContext:P,allowPartial:y,signal:x,onWarning:M});if($(x),0===N.length)return null;let z=r/b.TICKS_PER_SECOND,q=Math.ceil(z*n),B=P.createBuffer(2,q,n);S=k?k(P,x):(E=P,_=x,l=new Map,D=new WeakSet,L=!1,R=e=>{if(!D.has(e)){D.add(e);try{e.dispose()}catch{}}},F=()=>{if(!L){for(let e of(L=!0,_?.removeEventListener("abort",F),l.values()))e.then(e=>{e&&R(e.input)},()=>{});l.clear()}},_&&(_.aborted?L=!0:_.addEventListener("abort",F,{once:!0})),O=async e=>{$(_);let t=new m.Input({source:(0,p.fileSource)(e.file),formats:d.ALL_FORMATS});try{let r=await t.getPrimaryAudioTrack();if(L||_?.aborted)return R(t),$(_),null;if(!r){if(R(t),!0===e.hasAudio)throw Error("Expected audio track is missing from video file");return null}let a=new h.AudioBufferSink(r),n=await (0,v.trackBase)(ea(a.buffers(0,.001),_));if(L||_?.aborted)return R(t),$(_),null;return{input:t,sink:a,base:n}}catch(e){throw R(t),e}},{read:async(e,t,r)=>{$(_);let a=l.get(e.id);a||(a=O(e),l.set(e.id,a),a.catch(()=>{l.get(e.id)===a&&l.delete(e.id)}));let n=await a;if($(_),!n)return null;let i=await (0,v.gatherChunks)(ea(n.sink.buffers(n.base+t,n.base+r),_),{context:E,base:n.base,from:t,to:r,maxChannels:ew});if($(_),!i)return null;let{buffer:o,from:s,written:u}=i;return o.sampleRate===E.sampleRate?{buffer:o,from:s}:{buffer:await V({buffer:o,written:u,targetSampleRate:E.sampleRate,signal:_}),from:s}},dispose:F});try{if((0,C.hasMixState)(e)){let t=function({audioElements:e,reader:t,context:r,outputLength:n,sampleRate:i,allowPartial:l=!1,signal:o,onWarning:s}){let u=[];for(let m of e){if(m.muted)continue;let e=(0,g.clipSampleSpan)(m,i),d=e.start,h=Math.min(n,e.start+e.length);if(h<=d)continue;let{duration:p,retime:v,trimStart:y}=m,b=(0,a.shouldMaintainPitch)({rate:v?.rate??1,maintainPitch:v?.maintainPitch}),x=null,w=null,M=()=>w??=(async()=>{$(o);let e=m.buffer,a=y;if(!e&&m.asset){let r=Math.max(0,y+(0,c.getSourceTimeAtClipTime)({clipTime:0,retime:v,duration:p})-eE),n=y+(0,c.getSourceTimeAtClipTime)({clipTime:p,retime:v,duration:p})+eE;try{let i=await t.read(m.asset,r,n);if($(o),!i)return null;e=i.buffer,a=y-i.from}catch(e){return eu({error:e,element:m,asset:m.asset,interval:{from:m.startTime,to:m.startTime+p},allowPartial:l,signal:o,onWarning:s}),null}}if(!e)return null;if(!b)return{buffer:e,trimStart:a,retime:v};let n=await (0,f.renderRetimedBuffer)({audioContext:r,sourceBuffer:e,trimStart:a,clipDuration:p,retime:v,maintainPitch:!0});return $(o),{buffer:n,trimStart:0,retime:void 0}})();u.push({stripId:m.trackId?(0,T.ownTrackOf)(m.trackId):"",start:d,end:h,mix:async(r,a,u,f)=>{let d;$(o);let h=Math.max(0,u-e.start),w=Math.min(e.length,f-e.start);if(w<=h)return;x??=em(m,i);let k={left:r,right:a,origin:u};if(m.buffer||b){let e=await M();if($(o),!e)return;ed({element:m,buffer:e.buffer,trimStart:e.trimStart,retime:e.retime,outputBuffer:null,outputLength:n,sampleRate:i,range:[h,w],shape:x,target:k});return}if(!m.asset)return;let P=(0,g.clipTimeAtSample)(e,m.startTime,h,i),S=(0,g.clipTimeAtSample)(e,m.startTime,w,i),E=Math.max(0,y+(0,c.getSourceTimeAtClipTime)({clipTime:P,retime:v,duration:p})-eE),_=y+(0,c.getSourceTimeAtClipTime)({clipTime:S,retime:v,duration:p})+eE;try{d=await t.read(m.asset,E,_),$(o)}catch(e){eu({error:e,element:m,asset:m.asset,interval:{from:m.startTime+P,to:m.startTime+S},allowPartial:l,signal:o,onWarning:s});return}d&&ed({element:m,buffer:d.buffer,trimStart:y-d.from,retime:v,outputBuffer:null,outputLength:n,sampleRate:i,range:[h,w],shape:x,target:k})},release:()=>{x=null,w=null}})}return u}({audioElements:N,reader:S,context:P,outputLength:q,sampleRate:n,allowPartial:y,signal:x,onWarning:M});await (0,I.renderConsoleMix)({tracks:e,sources:t,output:[B.getChannelData(0),B.getChannelData(1)],sampleRate:n,signal:x})}else for(let e of N)$(x),!e.muted&&(e.buffer?await ec({element:e,buffer:e.buffer,trimStart:e.trimStart,context:P,outputBuffer:B,outputLength:q,sampleRate:n,signal:x}):e.asset&&await ef({element:e,asset:e.asset,reader:S,context:P,outputBuffer:B,outputLength:q,sampleRate:n,allowPartial:y,signal:x,onWarning:M}))}finally{S.dispose(),S=null}if($(x),"mix"===u)return B;if(await (0,A.applyMasterToBuffer)({buffer:B,tracks:e}),$(x),o){let e=Array.from({length:2},(e,t)=>B.getChannelData(t));await (0,w.normalizeLoudness)({channels:e,sampleRate:n,...s?{targetLufs:s}:{}}),$(x)}let H=await (0,i.applyAudioMasteringToBuffer)({audioBuffer:B});return $(x),H}finally{S?.dispose(),l||await Y(P)}}function eu({error:e,element:t,asset:r,interval:a,allowPartial:n,signal:i,onWarning:l}){if(G(e)||i?.aborted)throw e;let o=e instanceof ek?e:new ek({clipId:t.timelineElement.id,clipName:t.timelineElement.name,assetId:r.id,interval:a,cause:e});if(!n)throw o;l?.({clipId:o.clipId,clipName:o.clipName,assetId:o.assetId,interval:o.interval,message:o.message})}async function ec({element:e,buffer:t,trimStart:r,context:n,outputBuffer:i,outputLength:l,sampleRate:o,signal:s}){$(s);let u=(0,a.shouldMaintainPitch)({rate:e.retime?.rate??1,maintainPitch:e.retime?.maintainPitch})?await (0,f.renderRetimedBuffer)({audioContext:n,sourceBuffer:t,trimStart:r,clipDuration:e.duration,retime:e.retime,maintainPitch:!0}):void 0;$(s),ed({element:e,buffer:u??t,trimStart:u?0:r,retime:u?void 0:e.retime,outputBuffer:i,outputLength:l,sampleRate:o})}let eE=.25;async function ef({element:e,asset:t,reader:r,context:n,outputBuffer:i,outputLength:l,sampleRate:o,allowPartial:s=!1,signal:u,onWarning:f}){let{duration:m,retime:d,trimStart:h}=e,p=(e,a)=>r.read(t,Math.max(0,h+(0,c.getSourceTimeAtClipTime)({clipTime:e,retime:d,duration:m})-eE),h+(0,c.getSourceTimeAtClipTime)({clipTime:a,retime:d,duration:m})+eE);if((0,a.shouldMaintainPitch)({rate:d?.rate??1,maintainPitch:d?.maintainPitch})){let r;$(u);try{r=await p(0,m),$(u)}catch(r){eu({error:r,element:e,asset:t,interval:{from:e.startTime,to:e.startTime+m},allowPartial:s,signal:u,onWarning:f});return}r&&await ec({element:e,buffer:r.buffer,trimStart:h-r.from,context:n,outputBuffer:i,outputLength:l,sampleRate:o,signal:u});return}let v=em(e,o),y=(0,g.clipSampleSpan)(e,o).length;for(let r=0;r<m;r+=60){let a;$(u);let n=r+60,c=Math.min(n,m);try{a=await p(r,c),$(u)}catch(a){eu({error:a,element:e,asset:t,interval:{from:e.startTime+r,to:e.startTime+c},allowPartial:s,signal:u,onWarning:f});continue}a&&ed({element:e,buffer:a.buffer,trimStart:h-a.from,retime:d,outputBuffer:i,outputLength:l,sampleRate:o,range:[Math.floor(r*o),n>=m?y:Math.floor(n*o)],shape:v})}}function em(e,t){let r=(0,g.clipSampleSpan)(e,t).length;return{gains:(0,x.isEnvelopeDynamic)(e.envelope)?(0,x.renderEnvelopeGains)(e.envelope,r,t):null,pans:(0,S.isPanned)(e.timelineElement)?(0,S.renderPanValues)(e.timelineElement,r,t):null}}function ed({element:e,buffer:t,trimStart:r,retime:a,outputBuffer:n,outputLength:i,sampleRate:l,range:o,shape:s,target:u}){let{startTime:f,duration:m}=e,d=(0,g.clipSampleSpan)(e,l),h=d.start,[p,y]=o??[0,d.length],{gains:b,pans:x}=s??em(e,l),w=u?u.origin:0,M=u?Math.min(i,w+u.left.length):i,k=e=>u?0===e?u.left:u.right:n.getChannelData(e),P=(e,n)=>{let i=(0,g.clipTimeAtSample)(d,f,n,l),o=r+(0,c.getSourceTimeAtClipTime)({clipTime:i,retime:a,duration:m}),s=Math.max(0,o*t.sampleRate),u=e[0][0].length;if(s>=u)return null;let h=Math.floor(s),p=Math.min(u-1,h+1),v=s-h,y=0;for(let[t,r]of e)y+=r*(t[h]*(1-v)+t[p]*v);return y};if((0,S.isPanned)(e.timelineElement)){let r=(0,v.stereoSources)(t,0),a=(0,v.stereoSources)(t,1),n=k(0),i=k(1),l=x?{...S.CENTRE}:(0,S.panMatrix)((0,S.readPan)(e.timelineElement));for(let t=p;t<y;t++){let o=h+t;if(o>=M)break;let s=P(r,t),u=P(a,t);if(null===s||null===u)break;let c=b?b[t]:e.volume;x&&(0,S.writePanMatrix)(x[t],l),n[o-w]+=(l.ll*s+l.lr*u)*c,i[o-w]+=(l.rl*s+l.rr*u)*c}return}for(let r=0;r<2;r++){let a=k(r),n=(0,v.stereoSources)(t,r);for(let t=p;t<y;t++){let r=h+t;if(r>=M)break;let i=P(n,t);if(null===i)break;let l=b?b[t]:e.volume;a[r-w]+=i*l}}}r()}catch(e){r(e)}},!1),478401,e=>{"use strict";var t=e.i(274819);let r="waveform-summaries",a={read:0,missed:0,written:0,failed:0};async function n(e){try{if("u"<typeof navigator||!navigator.storage?.getDirectory)return null;let t=await navigator.storage.getDirectory();return await t.getDirectoryHandle(r,{create:e})}catch{return null}}function i(e){let t=e.replace(/[^a-zA-Z0-9_-]/g,"_");if(t.length<=80)return t;let r=0x811c9dc5,a=0x1000193;for(let t=0;t<e.length;t++)r=Math.imul(r^e.charCodeAt(t),0x1000193),a=Math.imul(a^e.charCodeAt(e.length-1-t),0x811c9dc5);return`${t.slice(0,40)}_${(r>>>0).toString(16)}${(a>>>0).toString(16)}`}function l({sourceKey:e,file:t}){return`${i(e)}.${t.size}.${Math.round(t.lastModified??0)}.v1.f32`}async function o({sourceKey:e,file:t,bucketSize:r}){try{let i,o=await n(!1);if(!o)return null;let s=l({sourceKey:e,file:t});try{i=await o.getFileHandle(s)}catch{return a.missed++,null}let u=function({bytes:e,bucketSize:t}){if(e.byteLength<32)return null;let r=new DataView(e);if(0x46575a47!==r.getUint32(0,!0)||1!==r.getUint32(4,!0))return null;let a=r.getFloat64(8,!0),n=r.getFloat64(16,!0),i=r.getUint32(28,!0);return r.getUint32(24,!0)===t&&0!==i&&e.byteLength===32+4*i&&a>0&&n>0&&Math.ceil(n/t)===i?{sampleRate:a,totalSamples:n,bucketSize:t,amplitudes:new Float32Array(e,32,i)}:null}({bytes:await (await i.getFile()).arrayBuffer(),bucketSize:r});if(!u)return await o.removeEntry(s).catch(()=>{}),a.missed++,null;return a.read++,u}catch{return a.failed++,null}}async function s({sourceKey:e,file:i,summary:o}){try{let s,f,m=await n(!0);if(!m)return;await u({sourceKey:e});let d=l({sourceKey:e,file:i}),h=await m.getFileHandle(d,{create:!0}),{header:p,peaks:v}=(s=new ArrayBuffer(32),(f=new DataView(s)).setUint32(0,0x46575a47,!0),f.setUint32(4,1,!0),f.setFloat64(8,o.sampleRate,!0),f.setFloat64(16,o.totalSamples,!0),f.setUint32(24,o.bucketSize,!0),f.setUint32(28,o.amplitudes.length,!0),{header:s,peaks:o.amplitudes});await (0,t.writeOpfsFile)({handle:h,path:[r],name:d,parts:[p,v]}),a.written++,await c(m)}catch{a.failed++}}async function u({sourceKey:e}){try{let t=await n(!1);if(!t)return;let r=`${i(e)}.`,a=[];for await(let e of t.keys())e.startsWith(r)&&a.push(e);for(let e of a)await t.removeEntry(e).catch(()=>{})}catch{}}async function c(e){let t=[];for await(let[r,a]of e.entries()){if("file"!==a.kind)continue;let e=await a.getFile();t.push({name:r,size:e.size,date:e.lastModified})}let r=t.reduce((e,t)=>e+t.size,0);for(let a of(t.sort((e,t)=>e.date-t.date),t)){if(r<=0x10000000)break;await e.removeEntry(a.name).catch(()=>{}),r-=a.size}}e.s(["readStoredSummary",0,o,"removeStoredSummaries",0,u,"waveformStoreStats",0,a,"writeStoredSummary",0,s])},153963,e=>{"use strict";e.s(["LruBytes",0,class{onEvict;map;bytes;constructor(e){this.onEvict=e,this.map=new Map,this.bytes=0}get size(){return this.map.size}has(e){return this.map.has(e)}peek(e){return this.map.get(e)?.value}get(e){let t=this.map.get(e);if(t)return this.map.delete(e),this.map.set(e,t),t.value}set(e,t,r){let a=this.map.get(e);a&&(this.bytes-=a.bytes,this.map.delete(e)),this.map.set(e,{value:t,bytes:r}),this.bytes+=r}resize(e,t){let r=this.map.get(e);r&&(this.bytes+=t-r.bytes,r.bytes=t)}delete(e){let t=this.map.get(e);return!!t&&(this.map.delete(e),this.bytes-=t.bytes,!0)}clear(){this.map.clear(),this.bytes=0}keys(){return this.map.keys()}shrinkTo(e,t){let r=0;for(let[a,n]of[...this.map]){if(this.bytes<=e)break;t?.(a,n.value)||(this.map.delete(a),this.bytes-=n.bytes,r++,this.onEvict?.(a,n.value))}return r}}])},556155,e=>{e.q(((typeof document!=="undefined"||/^blob:/.test(self.location.href)?"./":(function(h){var i=h.indexOf("/_next/");return i>=0?h.slice(0,i+1):new URL("./",h).href})(self.location.href))+"_next/static/media/summary.worker.0jrw3sz32eqv4.js"))},692119,e=>{e.v(function(t,r){return e.b(t,"static/chunks/turbopack-worker-0sjn--fhq~1cg.js",["static/chunks/0o7pfcyhrpn8..js","static/chunks/00.dqafnuej2z.js","static/chunks/turbopack-0i2prf56g3zoy.js"],r)})},437560,e=>e.a(async(t,r)=>{try{e.s(["waveformCache",()=>g]);var a=e.i(600383),n=e.i(956134),i=e.i(421733),l=e.i(478401),o=e.i(153963),s=e.i(415304),u=t([a]);[a]=u.then?(await u)():u;class m{summaries=new o.LruBytes;budget={name:"waveforms",used:()=>this.summaries.bytes,shrink:e=>void this.summaries.shrinkTo(e)};getSourceSummary({sourceKey:e,audioBuffer:t,sourceFile:r,audioUrl:a}){let n=this.summaries.get(e);if(n)return n;let i=this.buildSummary({sourceKey:e,audioBuffer:t,sourceFile:r,audioUrl:a}).catch(t=>{throw this.summaries.delete(e),t});return this.summaries.set(e,i,0),i.then(t=>{this.summaries.get(e)===i&&(this.summaries.resize(e,t.amplitudes.byteLength),(0,s.noteUse)(this.budget))},()=>{}),i}clearSource({sourceKey:e}){this.summaries.delete(e),(0,l.removeStoredSummaries)({sourceKey:e})}clearAll(){this.summaries.clear()}async buildSummary({sourceKey:e,audioBuffer:t,sourceFile:r,audioUrl:i}){if(t)return(0,n.buildSourceWaveformSummary)({sourceKey:e,buffer:t});if(r)try{return await c({sourceKey:e,file:r})}catch(e){if(r.type.startsWith("video/"))throw e}let l=null;if(r)l=await r.arrayBuffer();else if(i){let e=await fetch(i);if(!e.ok)throw Error(`Failed to fetch waveform source: ${e.status}`);l=await e.arrayBuffer()}if(!l)throw Error(`No waveform source available for ${e}`);let o=(0,a.createAudioContext)();try{let t=await o.decodeAudioData(l);return(0,n.buildSourceWaveformSummary)({sourceKey:e,buffer:t})}finally{o.close()}}}let d=null,h=!1,p=0,v=new Map;async function c({sourceKey:t,file:r}){let a=!(0,i.speedOff)("waveStore");if(a){let e=await (0,l.readStoredSummary)({sourceKey:t,file:r,bucketSize:128});if(e)return{sourceKey:t,...e}}let n=await function(t){if(h||(0,i.speedOff)("waveWorker")||"u"<typeof Worker)return Promise.resolve(null);if(!d){try{d=e.r(692119)(Worker,{type:"module"})}catch{return h=!0,Promise.resolve(null)}d.onmessage=e=>{let t=v.get(e.data.id);v.delete(e.data.id),t?.(e.data)},d.onerror=()=>{for(let e of(h=!0,d=null,v.values()))e(null);v.clear()}}let r=++p,a=d;return new Promise(e=>{v.set(r,e),a.postMessage({id:r,file:t,bucketSize:128})})}(r),o=n?.ok?{sourceKey:t,sampleRate:n.sampleRate,totalSamples:n.totalSamples,bucketSize:128,amplitudes:n.amplitudes}:await f({sourceKey:t,file:r});return a&&(0,l.writeStoredSummary)({sourceKey:t,file:r,summary:o}),o}async function f({sourceKey:t,file:r}){let{ALL_FORMATS:a,AudioBufferSink:n,Input:i}=await e.A(78784),{fileSource:l}=await e.A(59903),o=new i({source:l(r),formats:a});try{let e=await o.getPrimaryAudioTrack();if(!e)throw Error(`No audio track in ${t}`);let r=new n(e),a=[],i=0,l=0,s=0,u=0;for await(let{buffer:e}of r.buffers(0)){i||=e.sampleRate;let t=Array.from({length:e.numberOfChannels},(t,r)=>e.getChannelData(r));for(let r=0;r<e.length;r++){for(let e of t){let t=e[r]<0?-e[r]:e[r];t>s&&(s=t)}128==++u&&(a.push(s),s=0,u=0)}l+=e.length}if(u>0&&a.push(s),!i||0===a.length)throw Error(`Empty audio in ${t}`);return{sourceKey:t,sampleRate:i,totalSamples:l,bucketSize:128,amplitudes:Float32Array.from(a)}}finally{o.dispose()}}"u">typeof globalThis&&(globalThis.__gzWaveStore=l.waveformStoreStats);let g=new m;(0,s.joinBudget)(g.budget),r()}catch(e){r(e)}},!1)]);