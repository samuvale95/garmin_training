import numpy as np, sys
from PIL import Image, ImageDraw
W,H=393,521
def strip(p):
    a=np.array(Image.open(p).convert('LA'))[...,1]; return a.reshape(H,-1,W).transpose(1,0,2)
E=strip("out-01/strip.png"); R=strip("../run.png"); K=strip("../walk.png"); n=len(E)
PAPER=np.array([246,243,236],float); INK=np.array([25,22,20],float)
def paint(a):
    t=a[...,None]/255; return Image.fromarray((PAPER*(1-t)+INK*t).astype(np.uint8))
# compare: real playback speeds (easy 24 fps, run 30 fps, walk 20 fps)
out=[]
for t in range(160):
    s=t*0.025; c=Image.new('RGB',(W*3,H+30),tuple(PAPER.astype(int))); d=ImageDraw.Draw(c)
    for j,(name,a,fps) in enumerate((("easy-01",E,24),("run",R,30),("walk",K,20))):
        c.paste(paint(a[int(s*fps+1e-6)%len(a)]),(j*W,30)); d.text((j*W+170,8),name,fill=(0,0,0))
    out.append(c)
out[0].save("compare.webp",save_all=True,append_images=out[1:],duration=25,loop=0,quality=80,method=2)
sheet=Image.new('RGB',(W*6,(H+24)*2),tuple(PAPER.astype(int))); d=ImageDraw.Draw(sheet)
for i in range(12):
    k=i*n//12; x,y=(i%6)*W,(i//6)*(H+24)
    sheet.paste(paint(E[k]),(x,y+24)); d.text((x+10,y+6),f"ciclo {k+1} / video {k+13}",fill=(0,0,0))
    d.rectangle([x,y,x+W-1,y+H+23],outline=(180,170,160))
sheet.save("sheet.png")
def allsheet(a,p,cols=8):
    rows=-(-len(a)//cols); c=Image.new('RGB',(cols*W//2,rows*H//2),(255,255,255)); d=ImageDraw.Draw(c)
    for i,f in enumerate(a):
        c.paste(paint(f).resize((W//2,H//2),Image.LANCZOS),((i%cols)*W//2,(i//cols)*H//2)); d.text(((i%cols)*W//2+4,(i//cols)*H//2+4),str(i+1),fill=(200,0,0))
    c.save(p)
allsheet(E,"clips/raw/all.png"); allsheet(R,"clips/raw/run_all.png",7)
dist=lambda a,b: np.abs(a.astype(float)-b).mean()
for name,a in (("easy",E),("run",R),("walk",K)):
    c=np.array([dist(a[i],a[i+1]) for i in range(len(a)-1)])
    seam=dist(a[-1],a[0])
    print(name,"n",len(a),"seam %.2f consec mean %.2f min %.2f max %.2f ratio %.2f"%(seam,c.mean(),c.min(),c.max(),seam/c.mean()))
    print("  holds(<25% mean):",[i+1 for i,v in enumerate(c) if v<.25*c.mean()])
    g=[];
    for f in a:
        ys,xs=np.nonzero(f>127); top=ys.min()
        hx=xs[ys<top+70]; hy=ys[ys<top+70]
        g.append((top,ys.max(),xs.min(),xs.max(),hx.mean(),xs[(ys>top+100)&(ys<top+200)].mean()))
    g=np.array(g)
    for j,l in enumerate("top bottom left right headX torsoX".split()):
        print("  %s min %.0f max %.0f range %.0f drift(1st-last) %.1f"%(l,g[:,j].min(),g[:,j].max(),np.ptp(g[:,j]),g[-1,j]-g[0,j]))
    h=g[:,1]-g[:,0]; print("  height median %.0f min %.0f max %.0f"%(np.median(h),h.min(),h.max()), "edge px", int((a[:,[0,-1],:]>0).sum()+(a[:,:,[0,-1]]>0).sum()))
    low=a[:,int(g[:,1].max())-6:,:]>127; 
# whole clip trend: head width of cap as scale proxy and head position per video frame
V=np.stack([np.array(Image.open(f"clips/raw/{i:03d}.png").convert('L')) for i in range(1,97)])
cap=[];hx=[];top=[]
for f in V:
    ys,xs=np.nonzero(f<128); t=ys.min(); sel=(ys<t+45)
    cap.append(xs[sel].max()-xs[sel].min()); hx.append(xs[sel].mean()); top.append(t)
for l,v in (("capW",cap),("headX",hx),("top",top)):
    v=np.array(v,float); print("video",l,"min %.0f max %.0f mean by second"%(v.min(),v.max()),[round(float(v[i:i+24].mean()),1) for i in range(0,96,24)])
ys,xs=np.nonzero(V[0]<128); print("video height f1",ys.max()-ys.min())
S=V[:,::2,::2]; print("video paper: corner mean",S[:,:100,:100].mean(),"corner min",S[:,:100,:100].min(),"floor band mean",S[:,520:600,:].mean())
