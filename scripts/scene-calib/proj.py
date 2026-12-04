import numpy as np, json
H=np.load('H.npy'); q=json.load(open('quad.json')); W,D=q['W'],q['D']
Hi=np.linalg.inv(H)
def wof(x,z): return (H@np.array([x,z,1.]))[2]
# vertical: 95 px per metre at desk D3 (678,575)
def floor_inv(u,v):
    p=Hi@np.array([u,v,1.]); return p[:2]/p[2]
x3,z3=floor_inv(678,575+71)
S=95*wof(x3,z3)
def P(x,y,z):
    h=H@np.array([x,z,1.]); return (h[0]/h[2], (h[1]-S*y)/h[2])
def inv(u,v,y=0.0):
    x,z=floor_inv(u,v+95*y)
    for _ in range(5):
        pu,pv=P(x,y,z); x2,z2=floor_inv(pu,pv)  # where we land vs target
        tx,tz=floor_inv(u,v); fx,fz=floor_inv(pu,pv)
        x+= (tx-fx); z+=(tz-fz)
    return x,z
