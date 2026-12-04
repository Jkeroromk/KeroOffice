import numpy as np, json
from PIL import Image, ImageDraw
exec(open('calib.py').read().split("C=np.array")[0])
q=json.load(open('quad.json')); W,D=q['W'],q['D']
H=homog([(0,0),(W,0),(0,D),(W,D)],[q['C'],q['PR'],q['PL'],q['A']])
def P(x,z):
    v=H@np.array([x,z,1.]); return (v[0]/v[2],v[1]/v[2])
im=Image.open('/tmp/rooftop-full.png').convert('RGB'); d=ImageDraw.Draw(im)
for i in range(0,int(W)+1):
    d.line([P(i,0),P(i,D)],fill=(0,255,0),width=2)
for j in range(0,int(D)+1):
    d.line([P(0,j),P(W,j)],fill=(255,0,0),width=2)
for x in range(0,int(W)+1):
    for z in range(0,int(D)+1):
        u,v=P(x,z); d.text((u+3,v+2),f"{x},{z}",fill=(255,255,0))
im.resize((1344,760)).save('/tmp/gridover.png')
np.save('H.npy',H)
