import numpy as np, json
from PIL import Image, ImageDraw
def homog(src, dst):
    A=[]
    for (x,y),(u,v) in zip(src,dst):
        A.append([x,y,1,0,0,0,-u*x,-u*y,-u]); A.append([0,0,0,x,y,1,-v*x,-v*y,-v])
    _,_,V=np.linalg.svd(np.array(A,float)); H=V[-1].reshape(3,3); return H/H[2,2]
def inter(p,d,q,e):
    M=np.array([[d[0],-e[0]],[d[1],-e[1]]],float); t,u=np.linalg.solve(M,np.array(q)-np.array(p)); return np.array(p)+t*np.array(d)
C=np.array([1052,322.]); A=np.array([1565,1462.])
dX_back=(1,0.24); dZ_back=(1,-0.453); dX_front=(1,0.383); dZ_front=(1,-0.638)
PR=inter(C,dX_back,A,dZ_front); PL=inter(C,dZ_back,A,dX_front)
print('PR',PR,'PL',PL)
# unit square: C=(0,0) PR=(1,0) PL=(0,1) A=(1,1)
Hu=homog([(0,0),(1,0),(0,1),(1,1)],[C,PR,PL,A]); Hi=np.linalg.inv(Hu)
def to_unit(p):
    q=Hi@np.array([p[0],p[1],1.]); return q[:2]/q[2]
# desk: left (542,600) front (640,640) right (815,550)
L,F,R=[to_unit(p) for p in [(542,600),(640,640),(815,550)]]
short=F-L; long_=R-F
print('short unit',short,'long unit',long_)
# short edge along X => W*short[0]=0.8 ; long along Z => D*|long[1]|=1.6
W=0.8/abs(short[0]); D=1.6/abs(long_[1])
print('W,D',W,D)
json.dump({'C':C.tolist(),'PR':PR.tolist(),'PL':PL.tolist(),'A':A.tolist(),'W':W,'D':D},open('quad.json','w'))
