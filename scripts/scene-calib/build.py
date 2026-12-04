from proj import *
from PIL import Image, ImageDraw
import json, math
pi=math.pi
tops={'D1':(935,462),'D2':(1230,495),'D3':(678,575),'D4':(980,605),'D5':(1460,565),'D6':(690,765),'D7':(1235,740),'D8':(900,890)}
desks=[]
for k,(u,v) in tops.items():
    x,z=inv(u,v,0.75); desks.append([round(x,2),round(z,2)])
MEET={'x0':7.39,'x1':9.78,'z0':5.28,'z1':9.68,'table':[8.0,5.9,8.9,8.2],'door':[8.5,9.6]}
meetSeats=[[7.62,z,pi/2] for z in (6.3,7.05,7.8)]+[[9.3,z,-pi/2] for z in (6.3,7.05,7.8)]+[[8.45,5.55,0],[8.45,8.6,pi]]
lounge=[[2.4,8.1,pi/2],[2.45,9.0,pi/2],[3.5,8.45,pi],[1.6,6.8,0.6],
        [6.9,0.1,0],[6.9,1.7,pi],[7.4,-0.2,pi],[4.6,0.6,pi],[8.1,2.6,pi/2],[5.6,2.2,0.7],[6.0,4.2,0.4],[0.9,1.4,-0.6]]
obst=[]  # [x0,z0,x1,z1]
for x,z in desks: obst.append([x-0.42,z-0.82,x+0.42,z+0.82])
obst+= [MEET['table'], [1.35,7.55,2.15,9.65],[2.35,8.65,3.15,9.45],[3.1,8.8,3.7,9.4],
        [3.1,-3.2,5.5,-0.15],[5.9,-4.2,7.9,-2.0],[6.75,-1.25,7.6,-0.4],[5.85,-1.75,6.55,-1.0],[6.0,0.35,7.75,1.45],[8.5,-2,10,5.28],
        [3.75,0.0,4.55,0.75]]
# meeting room glass walls (thin), door gap on the left wall near the front
walls=[[7.33,5.22,7.45,MEET['door'][0]],[7.33,MEET['door'][1],7.45,9.9],[7.33,5.22,9.9,5.34]]
obst+=walls
# walkable area polygons (world): loft and terrace
loft=[[0.55,0.65],[3.75,0.65],[3.75,0.2],[8.4,0.2],[8.4,5.2],[7.33,5.2],[7.33,9.6],[0.55,9.6]]
terrace=[[3.75,0.2],[3.75,-0.1],[5.55,-0.1],[5.55,-1.3],[8.4,-1.3],[8.4,0.2]]
meetArea=[[7.45,5.34],[9.6,5.34],[9.6,9.55],[7.45,9.55]]
occ=[[x-0.4,0,z-0.8,x+0.4,0.8,z+0.8] for x,z in desks]+[[8.0,0,5.9,8.9,0.8,8.2],[1.35,0,7.55,2.15,0.85,9.65],[6.0,0,0.35,7.75,0.8,1.45]]
Hn=H/H[2,2]
data={'image':{'src':'/live/scenes/rooftop.webp','small':'/live/scenes/rooftop-1344.webp','w':2688,'h':1520},
 'H':[[round(float(v),8) for v in row] for row in Hn],'S':round(float(S/H[2,2]),4),'charHeight':1.0,
 'desks':desks,'meet':MEET,'meetSeats':[[round(a,2),round(b,2),round(c,4)] for a,b,c in meetSeats],'lounge':[[round(a,2),round(b,2),round(c,4)] for a,b,c in lounge],
 'obstacles':obst,'walkable':[loft,terrace,meetArea],'occluders':occ,'bounds':[-0.5,-4.5,10.5,10.5]}
json.dump(data,open('rooftop.json','w'),indent=1)
# overlay
im=Image.open('/tmp/rooftop-full.png').convert('RGB'); d=ImageDraw.Draw(im)
def poly(pts,col,w=3):
    d.line([P(x,0,z) for x,z in pts]+[P(pts[0][0],0,pts[0][1])],fill=col,width=w)
for a in data['walkable']: poly(a,(0,255,0),4)
for x0,z0,x1,z1 in obst: poly([[x0,z0],[x1,z0],[x1,z1],[x0,z1]],(255,60,60),2)
for i,(x,z) in enumerate(desks):
    sx,sz=x-0.85,z; u,v=P(sx,0,sz); d.ellipse([u-9,v-9,u+9,v+9],fill=(0,160,255)); d.text((u+10,v-8),f"seat{i}",fill=(255,255,255))
for x,z,f in meetSeats+lounge:
    u,v=P(x,0,z); d.ellipse([u-8,v-8,u+8,v+8],fill=(255,220,0))
im.resize((1344,760)).save('/tmp/scene_over.png')
print(json.dumps(data['H']),data['S'])
