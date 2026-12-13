// Last Ferry — an original, deterministic maritime study for Gaziyav.
// Screen space is measured in image heights. The sea is sampled in world metres.
#include <metal_stdlib>
using namespace metal;
struct Params { uint width, height, shot, frame, fps, subdiv; };
constant float TAU = 6.28318530718f;

float rnd(uint n) {
    n ^= n >> 16; n *= 0x7feb352du; n ^= n >> 15; n *= 0x846ca68bu; n ^= n >> 16;
    return float(n)*(1.0f / 4294967296.f);
}
float lattice(int2 p) { return rnd(uint(p.x)*0x9e3779b1u + uint(p.y)*0x7f4a7c15u); }
float noise(float2 p) {
    int2 i=int2(floor(p));
    float2 f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(lattice(i),lattice(i+int2(1,0)),f.x),
               mix(lattice(i+int2(0,1)),lattice(i+int2(1,1)),f.x),f.y);
}
float fbm(float2 p) {
    float n=0.,a=.52;
    for(int k=0;k<6;k++){
        n+=noise(p)*a;
        p=2.055*float2(.8*p.x+.6*p.y,-.6*p.x+.8*p.y)+13.29;
        a*=.49;
    }
    return n;
}
float sq(float v){return v*v;}
float bell(float x,float w){return exp(-sq(x/w));}
struct Camera {
    float t,phase,pan,eye,f,top,drift,travel,scale,radius,pixel;
    float2 sun;
    uint shot;
};
Camera camera(Params u) {
    Camera c;
    c.shot=u.shot;
    c.pixel=1./u.height;
    c.t=float(u.frame)/float(u.fps);
    c.phase=TAU*c.t/(124./24.);
    float k=c.t/4.-.5;
    bool loop = u.shot==0 || u.shot==4;
    float a=loop ? .50*sin(c.phase):k;
    float bob=loop ? cos(c.phase):sin(c.phase+.43);
    c.top=.463+.006*bob+.017*a;
    c.eye=1.27+.07*bob;
    c.pan=.075*a;
    c.drift=.76*a;
    c.travel=loop?.23*sin(c.phase):.50*k;
    c.f=1.03;
    c.scale=1.;
    c.sun=float2(-.095+c.pan,.085-.006*a);
    c.radius=.046;
    if(u.shot==0) {
        // The landing page mirrors and stretches the water beneath its own sky.
        // x' = 1.17 - 1.35*x, so this reflection lands at x' = 0.73.
        c.pan=0.;
        c.top=0.;
        c.sun=float2(-.313333,.048);
        c.radius=.039;
        c.eye=.91+.02*bob;
        c.drift=.27*sin(c.phase);
    } else if(u.shot==4) {
        c.pan=.016*sin(c.phase);
        c.top=.45+.003*bob;
        c.sun=float2(.411+c.pan,.074);
    } else if (u.shot==2) {
        c.top=.319+.049*k+.012*bob;
        c.f=.91;
        c.eye=.41+.025*sin(c.phase*2.);
        c.drift=1.32*k;
        c.travel=1.25*k;
        c.pan=-.118*k;
        c.scale=.73;
        c.sun=float2(.132+c.pan,.052-.016*k);
        c.radius=.037;
    } else if (u.shot==3){
        c.top=.557-.025*k;
        c.eye=2.35;
        c.drift=-.95*k;
        c.travel=.42*k;
        c.f=1.62;
        c.pan=.07*k;
        c.scale=1.22;
        c.sun=float2(.019+c.pan,.127-.020*k);
        c.radius=.105;
    }
    return c;
}
float3 sky(float2 p, Camera c){
    float h=p.y;
    float dx=p.x-c.sun.x;
    float d=length(p-c.sun);
    float glow=bell(dx,.48);
    float3 horizon=mix(float3(.97,.49,.29),float3(1.07,.785,.40),glow);
    float3 mid=mix(float3(.69,.387,.419),float3(1.03,.562,.291),glow);
    float3 high=mix(float3(.116,.222,.346),float3(.44,.33,.40),glow);
    float z=h/c.scale;
    float3 col=mix(horizon,mid,smoothstep(.0,.22,z));
    col=mix(col,high,smoothstep(.14,.49,z));
    col+=float3(.18,.14,.048)*bell(d,.235*c.scale);
    float wind=(c.shot==0 || c.shot==4)?.052*sin(c.phase):.036*c.t;
    float2 q=float2((p.x-c.pan)*2.1-wind,z*14.1);
    q.y+=.65*noise(q*.75)+.33*q.x;
    q+=.34*float2(noise(q),noise(q+78.3));
    float n=fbm(q);
    float density=smoothstep(.493,.68,n)*smoothstep(.01,.12,z);
    float rim=smoothstep(.008,.20,n-fbm(q+float2(-.056*dx*rsqrt(.012+dx*dx),-.28)));
    float3 cover=mix(float3(.34,.26,.35),float3(.97,.475,.25),.87*glow*bell(z,.4));
    cover=mix(cover,float3(1.09,.708,.36),.79*rim);
    float grain=fbm(q*7.3+float2(3,7))-.49;
    col=mix(col,cover+.18*grain,density*(.89-.32*glow));
    float cirrus=smoothstep(.53,.84,fbm(q*float2(1.6,3.25)+1.9*grain));
    col+=float3(.137,.08,.041)*cirrus*bell(z-.33,.2);
    float2 wisps=float2(p.x*4.5-c.pan*4.5-wind,z*84.+.57*q.x);
    float streak=smoothstep(.48,.78,fbm(wisps))*.46*bell(z-.105,.13);
    col=mix(col,mix(float3(.6,.30,.30),float3(1.18,.725,.32),glow),streak);
    col=mix(col,float3(1.,.69,.30),.34*bell(d,c.radius*2.5));
    float a=1.-smoothstep(c.radius-c.pixel*.8,c.radius+c.pixel*.8,d);
    col+=float3(.13,.178,.118)*exp(-d/(c.radius*.98));
    col=mix(col,mix(float3(1.11,.836,.455),float3(1.18,1.13,.887),
                    smoothstep(-1.,.68,(h-c.sun.y)/c.radius)),a);
    return col;
}
// The same ridges are queried by the direct view and the displaced reflection.
float3 land(float3 col,float2 p,Camera c) {
    float y=p.y;
    if(y>.35) return col;
    float dx=p.x-c.sun.x;
    float haze=bell(dx,.48);
    float x=p.x-c.pan;
    float jagged=fbm(float2(x*68.2,7.9))-.48;
    float opening=c.shot==4?.4:-.024;
    float farH=c.scale*(.005+.156*smoothstep(.02,.86,abs(x-opening))*
          (.24+1.15*fbm(float2(x*4.,1.346)))+.013*noise(float2(x*22.,3.))+.013*jagged);
    float aa=c.pixel;
    col=mix(col,mix(float3(.565,.344,.39),float3(.96,.58,.34),.86*haze),
        1.-smoothstep(farH-aa,farH+aa,y));
    float midH=c.scale*(-.016+.144*smoothstep(.18,.88,abs(x-opening-.006))*
        (.40+1.27*fbm(float2(x*5.8+c.drift*.015,11.2)))+.023*noise(float2(x*10.,4.2))+.010*jagged);
    col=mix(col,mix(float3(.28,.242,.345),float3(.74,.42,.337),.95*haze),
        1.-smoothstep(midH-aa,midH+aa,y));
    float u=(x+.031*c.drift)*((c.shot==2 || c.shot==4)?-1.:1.);
    float head=c.shot==3 ? .70 : .34;
    if (u<head-.045 || y>.27) return col;
    float cliff=smoothstep(head-.02,head+.23,u)*(.089+.024*fbm(float2(u*32.,4.2)))
        +.15*smoothstep(head+.29,head+.79,u);
    cliff+=.021*(fbm(float2(u*65.,8.1))-.48)+.008*(noise(float2(u*175.,3.))-.5);
    cliff*=c.scale;
    float ground=cliff;
    float belt=smoothstep(head+.22,head+.34,u)*.032;
    if(c.shot==2)belt=.019*smoothstep(head,head+.16,u);
    // Broken ridgeline of wind-bent pines.
    if (belt>.0005){
        float s=u*108.;
        for(int j=-1;j<2;j++){
            float cell=floor(s)+float(j);
            float height=belt*(.38+noise(float2(cell*16.3,5.8)));
            float taper=abs(s-cell-.65-.2*noise(float2(cell,1.5)) + (y-ground)*4.);
            float tip=1.-taper*1.07 + .14*(noise(float2(s*1.4,y*581.))-.5);
            cliff=max(cliff,ground+height*tip);
        }
    }
    float3 rock=mix(float3(.068,.10,.167),float3(.265,.176,.213),haze+.22*noise(float2(u*103.+y*42.,y*9.)));
    rock+=float3(.11,.071,.045)*bell(y-cliff,.0023);
    rock+=float3(.09,.042,.027)*smoothstep(.52,.84,fbm(float2(98.*u+y*39.,y*22.)))*bell(y-ground*.5,.08);
    if(y>ground-.007)rock*=.70;
    col=mix(col,rock,1.-smoothstep(cliff-aa,cliff+aa,y));
    if(c.shot==2 || c.shot==3)return col;
    float2 L=float2(u-(head+.216),y/c.scale-.094);
    if(abs(L.x)>.11 || L.y>.175)return col;
    float lux=length(L-float2(0,.085));
    float3 brick=mix(float3(.54,.291,.196),float3(.076,.099,.15),smoothstep(-.007,-.001,L.x));
    if(L.y<.075 && L.y>-.005 && abs(L.x)<.0125-L.y*.071) {
        if (abs(L.y-.048)<.007) brick*=float3(.73,.52,.53);
        col=brick;
        if(abs(L.x+.002)<.0016 && abs(L.y-.031)<.0034)col=float3(.93,.61,.247);
    }
    if(abs(L.x)<.016 && L.y>.070 && L.y<.083 && (abs(L.y-.081)<.0011 || abs(fract((L.x+.016)/.0062)-.5)>.38))col=rock;
    if(abs(L.x)<.017 && (abs(L.y-.071)<.003 || abs(L.y-.091)<.002))col=rock;
    if(abs(L.x)<.009 && abs(L.y-.083)<.008)col=rock;
    if(abs(L.x)<.007 && abs(L.y-.083)<.005)col=float3(1.23,.911,.58);
    if(L.y>.092 && L.y<.105-abs(L.x)*.91)col=rock;
    if(abs(L.x)<.00096 && L.y>.098 && L.y<.115)col=rock;
    if(L.x>.018 && L.x<.066 && L.y<.032-abs(L.x-.042)*.56)col=rock;
    if((abs(L.x-.038)<.003 || abs(L.x-.05)<.003) &&abs(L.y-.014)<.004)col=float3(1.,.63,.267);
    col+=float3(.35,.143,.051)*bell(lux,.018);
    return col;
}

// Analytic sum of gravity waves and short wind-driven ripples. Octaves fade out
// before their projected wavelength falls below a pixel on the receding surface.
float3 waveBand(float2 p, float phase, float k, float gradient, float speed, float angle){
    float3 outWave=float3(0);
    for (int i=0;i<5;i++){
        float a=angle + float(i)*2.38;
        float2 dir=float2(sin(a)*.71,cos(a));
        float freq=k*(1.+.142*i);
        float theta=freq*dot(dir,p)+phase*(speed+float(i%2))+i*38.89+angle*5.2;
        float sy=sin(theta), cy=cos(theta);
        outWave += gradient*float3((sy-.12*cy*cy)/freq,dir*cy*(1.+.24*sy));
    }
    return outWave;
}
float3 water(float2 p,Camera c){
    float y=max(.0003,-p.y);
    float2 eye=float2(c.drift,c.travel);
    float2 ray=float2((p.x-c.pan)/c.f,1.);
    float z=c.eye*c.f/y;
    float footprint=c.pixel*z/y;
    float2 st=ray*z+eye;
    float3 sea=float3(0);
    float k=1.86, amount=.028+.009*smoothstep(.12,.46,y);
    float2 coords=st;
    for (int i=0;i<6;i++){
        float keep=1.-smoothstep(1.2,4.1,footprint*k);
        if(keep<.0001)break;
        float speed=round(sqrt(k)*2.36);
        float3 w=waveBand(coords,c.phase,k,amount*keep,speed,1.33+i*1.743);
        sea+=w;
        coords=st+float2(sea.y,-sea.z)*.45 - ray*sea.x*min(z/c.eye,3.1);
        k*=2.21;
        amount*=.86;
    }
    // Subpixel wave crests at the horizon merge into long bands of colour.
    float distant=1.-smoothstep(.012,.089,y);
    if (distant>0.) {
        float2 plane=float2(p.x*21.-c.pan*19., y*655.);
        float2 motion=float2(sin(c.phase),cos(c.phase));
        sea.z+=.074*distant*(noise(plane+.45*motion)-.5);
        sea.y+=.055*distant*(noise(plane*.79-.31*motion)-.5);
    }
    float3 direction=normalize(float3(ray.x,-y/c.f,1.));
    float3 n=normalize(float3(-sea.y,1.,-sea.z));
    float3 r=reflect(direction,n);
    float2 projected=float2(r.x,r.y)*c.f/max(.2,r.z)+float2(c.pan,0);
    float2 d=projected-c.sun;
    float proximity=bell(d.x,.405*c.scale);
    float dawn=exp(-abs(projected.y)*7.3/c.scale);
    float3 skyLow=mix(float3(.79,.422,.342),float3(1.18,.847,.445),proximity);
    float3 env=mix(float3(.205,.348,.491),skyLow,dawn);
    env+=float3(.48,.249,.08)*bell(d.x,.261)*bell(d.y,.167);
    float ridge=smoothstep(.15,.79,abs(projected.x-c.pan-(c.shot==4?.38:0.)));
    float shelter=smoothstep(.31,.56,(projected.x-c.pan)*((c.shot==2 || c.shot==4)?-1.:1.));
    float shore=c.shot==0?.021:.09*ridge+.07*shelter;
    float body=smoothstep(shore-.048,shore+.057,projected.y);
    env=mix(float3(.12,.149,.215),env,.13+.87*body);
    float f=saturate(1.+dot(direction,n));
    float fresnel=.158+.842*f*f*f;
    float3 deep=mix(float3(.014,.081,.122),float3(.048,.283,.312),saturate(.33+sea.z*3.1+sea.x*3.));
    float3 col=mix(deep,env,fresnel);
    float gloss=c.radius*(.96+.14*c.scale)+.008;
    float rad=length(d*float2(.84,1.0));
    float core=1.-smoothstep(.67*gloss,1.29*gloss,rad);
    float strength=.79*core+.65*bell(rad,gloss*1.62)+.22*bell(rad,gloss*3.1);
    // Long, defocused chain of secondary facet reflections in the near field.
    float2 facet=float2(d.x*.65, d.y*.31);
    float catchlight=exp(-dot(facet,facet)/.014);
    float flash=smoothstep(.07,.165,-sea.z)*smoothstep(.12,.22,y);
    col+=float3(1.08,.586,.249)*catchlight*(.096+flash*1.36);
    col+=float3(1.,.67,.245)*strength*sqrt(fresnel);
    col+=float3(.12,.145,.158)*saturate(strength-.69);
    float3 gold=mix(float3(.256,.205,.264),float3(.965,.525,.271),.78*proximity);
    col=mix(col,gold,.26*exp(-y*42.));
    col+=float3(.06,.026,.012)*bell(p.x-c.sun.x,.25)*exp(-y*2.);
    if((c.shot==1 || c.shot==4) && y<.18){
        float lamp=p.x-(c.shot==4?-.556:.556)-c.pan+.031*c.drift+sea.y*.37;
        col+=float3(.91,.55,.19)*bell(lamp,.016)*bell(projected.y-.177,.036)*exp(-y*8.);
    }
    return col;
}

float3 sailboat(float3 col,float2 p,Camera c){
    float x=-.126+c.pan-c.drift*.041+.014*(c.t-2.);
    float y=-.037+.0021*sin(c.t*3.5);
    float2 q=(p-float2(x,y))/.154;
    if(abs(q.x)>1.3 || abs(q.y)>1.3)return col;
    bool mirrored=q.y<-.025;
    float strength=1.;
    if(mirrored){
        float s=noise(float2(q.x*4.,q.y*58.-c.t));
        q=float2(q.x+.245*(s-.5), -q.y*1.2+.076*(s-.5));
        strength=(.13+.52*s)*saturate(1.-q.y*1.25);
    }
    q.x+=.034*q.y*sin(c.t*2.7);
    float3 hull=float3(.074,.078,.116);
    float3 paint=col;
    float xx=q.x, yy=q.y;
    // A warm, translucent mainsail and its smaller backlit jib.
    if(yy>.145 && yy<.954){
        float left=-.482*(1.-yy)+.032*sq(yy);
        float right=.40*(1.-yy);
        if(xx<-.012 && xx>left) {
            float weave=smoothstep(left,-.012,xx);
            paint=mix(float3(.51,.201,.13),float3(.965,.54,.242),weave);
            if(fract(yy*7.+.56*xx)<.047) paint*=.84;
            if(xx<left+.014)paint=hull;
        }
        if(xx>.043 && xx<right && yy>.17) {
            paint=mix(float3(1.,.726,.361),float3(.87,.34,.153),smoothstep(.036,right,xx));
            if(xx>right-.012)paint=float3(.29,.128,.096);
        }
    }
    if(abs(xx)<.008 && yy<1.011 && yy>.039)paint=hull;
    if(yy>.965 && yy<1.01 && xx<0 && xx>-.132 && abs(yy-.987-.009*sin(27.*xx+c.t*4.))<.024+.145*xx)
        paint=float3(.52,.102,.077);
    if(abs(yy-.14)<.011 && xx>-.451 && xx<.02)paint=hull;
    if(abs(xx+.059)<.137 && yy<.114 && yy>.06)paint=hull;
    if(abs(xx+.049)<.05 && yy<.101 && yy>.088)paint=float3(1.,.673,.26);
    float rail=.068+.099*sq(xx+.05);
    if(xx>-.47+abs(yy-.07)*.8 && xx<.48-abs(yy-.09)*1.64 && yy<rail && yy>-.022+.114*sq(xx))
        paint=yy>rail-.012 ? float3(.78,.39,.16) : hull;
    if(!mirrored && xx<.31 && xx>-1.15 && abs(yy+.005)<.008)paint+=float3(.22,.133,.071);
    return mix(col,paint,strength);
}

float gull(float2 p, float t, float wing, float roll){
    float2 a=float2(p.x+p.y*roll,p.y-p.x*roll)/wing;
    float x=abs(a.x)*(a.x>0.?.86:1.16), y=a.y;
    if(x>1.04 || abs(y)>.95)return 0.;
    float beat=sin(5.1*t+.08*a.x);
    float elbow=.218+.186*beat;
    float tip=.07+.47*sin(5.1*t-.57);
    float u=min(1.,x/.47),v=max(0.,(x-.47)/.53);
    float line=elbow*(u*1.48-.48*u*u)+v*(tip-elbow)+.22*v*(1.-v);
    float thick=.056+.029*sin(u*3.14159)-.054*v;
    float cover=1.-smoothstep(thick,thick+.025,abs(y-line));
    float chest=1.-smoothstep(.012,.022,sq((a.x+.042)*.77)+sq(y*1.65));
    float head=1.-smoothstep(.002,.005,sq(a.x+.178)+sq((y-.041)*1.34));
    return max(head,max(chest,cover));
}

float3 shade(float2 p,Camera c){
    float3 col;
    if(p.y<0.)col=water(p,c);
    else {
        col=land(sky(p,c),p,c);
        if(c.shot==3) {
            for(int i=0;i<3;i++){
                float u=.5-c.t*.203;
                float2 point=float2(u-.087*i,.142+.038*sin(c.t*1.05+i*.52)+float(i%2)*.045);
                float wing=.040-.007*i;
                float fly=gull(p-point,c.t+i,wing,.09*sin(2.*c.t+i*1.55));
                col=mix(col,float3(.126,.091,.13),fly);
            }
        }
    }
    if(c.shot==2) col=sailboat(col,p,c);
    return max(float3(0.),col);
}
kernel void coast(device uchar4* pixels [[buffer(0)]],constant Params& u [[buffer(1)]],
                  uint2 id [[thread_position_in_grid]]){
    Camera c=camera(u);
    float3 color=float3(0);
    float2 uv=(float2(id)+.5)/float2(u.width,u.height);
    float2 p=float2((uv.x-.5)*float(u.width)/float(u.height),c.top-uv.y);
    if(u.shot==0) p.y*=.59;
    for(uint y=0;y<u.subdiv;y++)for(uint x=0;x<u.subdiv;x++){
        float2 sub=(float2(x,y)+.5)/float(u.subdiv)-.5;
        Camera motion=c;
        // Interleaved shutter samples soften specular aliasing without a second pass.
        float shutter=(float((x*5+y*7)%(u.subdiv*u.subdiv))+.5)/float(u.subdiv*u.subdiv)-.5;
        motion.phase+=shutter*.54*TAU/(u.fps*(124./24.));
        color+=shade(p+sub*c.pixel,motion);
    }
    color/=float(u.subdiv*u.subdiv);
    float v=1.-.34*dot(uv-.5,uv-.5);
    color*=v;
    float3 over=max(color-.87,0.);
    color=min(color,.87)+.13*(1.-exp(-over/.13));
    float dither=rnd(id.x+id.y*u.width)-.5;
    pixels[id.y*u.width+id.x]=uchar4(uchar3(saturate(color+(dither/255.))*255.+.5),255);
}
